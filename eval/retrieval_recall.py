#!/usr/bin/env python3
"""Retrieval recall eval: legacy AnswerPipeline vs Sydney shadow retrieval.

Runs OFFLINE against the live knowledge index (``data/knowledge.sqlite3`` +
``data/embeddings/`` shards) in-process — no HTTP, no auth, no generation.
Both retrievers are exercised through their real code paths:

- ``pipeline``  — ``rag.pipeline.AnswerPipeline.retrieve`` (query expansion,
  hybrid BM25+vector RRF, relevance gate, diversity selection, expansions).
- ``sydney``    — ``sydney.integration.RamaSydneyRuntime.shadow_retrieve``
  with ``sydney_rerank_v1`` OFF (SydneyRetriever RRF + SydneyReranker).
- ``sydney_rerank`` — same path with ``sydney_rerank_v1`` ON (entity
  expansion hop + QualityReranker). Only run with ``--sydney-rerank``.

Relevance labels live in ``eval/retrieval_cases.jsonl``: document-level
(``expected_document_ids``) for corpus docs, chunk-level
(``expected_chunk_ids``) for Q&A records. ``answerable: false`` cases measure
abstention behaviour (result counts / score floors) instead of recall.

Usage:
    /opt/anaconda3/bin/python3 eval/retrieval_recall.py \
        --sydney-rerank --out eval/retrieval_recall_results.json
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "rama-platform" / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

KS = (5, 8)


# ---------------------------------------------------------------------------
# stubs: models + settings (embedding via llama_cpp GGUF, same file the live
# daemon uses; no daemon socket needed for ~200 short query embeds)
# ---------------------------------------------------------------------------

class _LlamaEmbedder:
    def __init__(self, model_path: Path):
        self.model_path = model_path
        self._llm = None

    def _load(self):
        if self._llm is None:
            from llama_cpp import Llama
            self._llm = Llama(model_path=str(self.model_path), embedding=True,
                              n_ctx=2048, verbose=False)
        return self._llm

    def embed(self, texts: list[str]) -> list[list[float]]:
        llm = self._load()
        return [list(map(float, llm.embed(t))) for t in texts]


class StubModels:
    """Minimal ModelManager stand-in: embedder present, embed() async."""

    def __init__(self, embedder: _LlamaEmbedder | None):
        self.embedder = embedder if embedder is not None else None
        self._emb = embedder

    async def embed(self, texts: list[str]):
        if self._emb is None:
            return None
        return await asyncio.to_thread(self._emb.embed, texts)

    def status(self) -> dict:
        return {"backend": "llamacpp", "model": "stub", "loaded": True,
                "embedding_model": "default", "embeddings": self.embedder is not None}


class StubSettings:
    def __init__(self, sydney_flags: dict):
        self._flags = sydney_flags

    def section(self, name: str) -> dict:
        return dict(self._flags) if name == "sydney" else {}


# ---------------------------------------------------------------------------
# relevance
# ---------------------------------------------------------------------------

def _chunk_id(rec: dict) -> str | None:
    cid = rec.get("chunk_id")
    if cid:
        return str(cid)
    meta = rec.get("metadata") or {}
    if meta.get("chunk_id"):
        return str(meta["chunk_id"])
    rid = str(rec.get("id") or "")
    # sydney records carry the chunk_id as id ("<document_id>:<ord>")
    return rid if ":" in rid else None


def _document_id(rec: dict, chunk_id: str | None) -> str | None:
    did = rec.get("document_id") or (rec.get("metadata") or {}).get("document_id")
    if did:
        return str(did)
    if chunk_id and ":" in chunk_id:
        return chunk_id.rsplit(":", 1)[0]
    return None


def is_relevant(rec: dict, case: dict) -> bool:
    cid = _chunk_id(rec)
    if cid and cid in case["_exp_chunks"]:
        return True
    did = _document_id(rec, cid)
    return bool(did and did in case["_exp_docs"])


def score_records(records: list[dict], case: dict) -> dict:
    """Per-query metrics at each k in KS."""
    out = {}
    exp_items = len(case["_exp_docs"]) + len(case["_exp_chunks"])
    for k in KS:
        top = records[:k]
        hits = [i for i, r in enumerate(top) if is_relevant(r, case)]
        found_items = set()
        for r in top:
            cid = _chunk_id(r)
            did = _document_id(r, cid)
            if cid and cid in case["_exp_chunks"]:
                found_items.add(("c", cid))
            if did and did in case["_exp_docs"]:
                found_items.add(("d", did))
        out[f"recall@{k}"] = len(found_items) / exp_items if exp_items else 0.0
        out[f"precision@{k}"] = len(hits) / k
        out[f"hit@{k}"] = 1.0 if hits else 0.0
        out[f"rr"] = (1.0 / (hits[0] + 1)) if hits else 0.0
    return out


def aggregate(per_case: list[dict]) -> dict:
    n = len(per_case) or 1
    metrics = {}
    for k in KS:
        for m in (f"recall@{k}", f"precision@{k}", f"hit@{k}"):
            metrics[m] = round(sum(c[m] for c in per_case) / n, 4)
    metrics["mrr"] = round(sum(c["rr"] for c in per_case) / n, 4)
    return metrics


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------

async def run(args) -> dict:
    from rama_server.rag.index import KnowledgeIndex
    from rama_server.rag.pipeline import AnswerPipeline
    from rama_server.sydney.integration import RamaSydneyRuntime

    db = ROOT / args.db
    emb_dir = ROOT / args.embeddings
    config = json.loads((ROOT / "config.json").read_text())

    index = KnowledgeIndex(db, embed_dir=emb_dir)
    print(f"[index] {index.stats()}", file=sys.stderr)

    embed_path = ROOT / config.get("retrieval", {}).get(
        "embedding_model", "default_embedding_model/nomic-embed-text-v1.5.Q6_K.gguf")
    if not embed_path.is_file():
        embed_path = Path(config["retrieval"]["embedding_model"]).expanduser()
    embedder = _LlamaEmbedder(embed_path) if embed_path.is_file() else None
    if args.no_embeddings:
        embedder = None
    if embedder is None:
        print("[warn] embedding GGUF not found/disabled; vector search disabled", file=sys.stderr)
    models = StubModels(embedder)

    pipe = AnswerPipeline(index, models, config)

    cases = []
    for line in Path(args.cases).read_text().splitlines():
        if line.strip():
            case = json.loads(line)
            case["_exp_chunks"] = set(case.get("expected_chunk_ids") or [])
            case["_exp_docs"] = set(case.get("expected_document_ids") or [])
            cases.append(case)
    if args.limit:
        cases = cases[: args.limit]

    collection_ids = sorted({c["collection_id"] for c in cases if c.get("collection_id")})
    print(f"[eval] {len(cases)} cases, {len(collection_ids)} collections, "
          f"mode={args.mode}, systems=pipeline,sydney"
          f"{',sydney_rerank' if args.sydney_rerank else ''}", file=sys.stderr)

    # two runtimes: base shadow vs quality-pass shadow
    runtime_base = RamaSydneyRuntime(index, models, StubSettings({}),
                                     ROOT / "data", ROOT, accounts=None)
    runtime_rr = (RamaSydneyRuntime(index, models,
                                    StubSettings({"sydney_rerank_v1": True}),
                                  ROOT / "data", ROOT, accounts=None)
                  if args.sydney_rerank else None)

    results = {"pipeline": [], "sydney": [], "sydney_rerank": []}
    abstain = {"pipeline": [], "sydney": [], "sydney_rerank": []}
    t0 = time.time()

    for i, case in enumerate(cases, 1):
        q = case["query"]
        row = {"id": case["id"], "collection": case["collection"],
               "answerable": case["answerable"]}

        # -- pipeline -----------------------------------------------------
        try:
            prec, _info = await pipe.retrieve(q, collection_ids, args.mode)
        except Exception as exc:  # noqa: BLE001
            print(f"[warn] pipeline failed on {case['id']}: {exc}", file=sys.stderr)
            prec = []
        row["pipeline"] = prec

        # -- sydney base ---------------------------------------------------
        try:
            sres = await runtime_base.shadow_retrieve(q, collection_ids, top_k=args.top_k)
            srec = sres.get("records", [])
        except Exception as exc:  # noqa: BLE001
            print(f"[warn] sydney failed on {case['id']}: {exc}", file=sys.stderr)
            srec = []
        row["sydney"] = srec

        # -- sydney + quality rerank ---------------------------------------
        if runtime_rr is not None:
            try:
                rres = await runtime_rr.shadow_retrieve(q, collection_ids, top_k=args.top_k)
                rrec = rres.get("records", [])
            except Exception as exc:  # noqa: BLE001
                print(f"[warn] sydney_rerank failed on {case['id']}: {exc}", file=sys.stderr)
                rrec = []
            row["sydney_rerank"] = rrec

        for sysname, recs in (("pipeline", prec), ("sydney", srec),
                              ("sydney_rerank", row.get("sydney_rerank", []))):
            if sysname == "sydney_rerank" and runtime_rr is None:
                continue
            if case["answerable"]:
                results[sysname].append({**score_records(recs, case),
                                         "collection": case["collection"],
                                         "n": len(recs)})
            else:
                scores = [float(r.get("relevance") or r.get("score") or 0.0)
                          for r in recs[:1]]
                abstain[sysname].append({
                    "n_results": len(recs),
                    "top_score": round(scores[0], 4) if scores else None,
                    "empty": not recs,
                })
        if i % 10 == 0:
            print(f"[eval] {i}/{len(cases)} ({time.time()-t0:.0f}s)", file=sys.stderr)

    answerable = [c for c in cases if c["answerable"]]
    systems = ["pipeline", "sydney"] + (["sydney_rerank"] if runtime_rr else [])
    summary = {"n_cases": len(cases), "n_answerable": len(answerable),
               "mode": args.mode, "top_k": args.top_k, "ks": list(KS),
               "elapsed_s": round(time.time() - t0, 1), "systems": {}}
    for sysname in systems:
        per = results[sysname]
        summary["systems"][sysname] = {"overall": aggregate(per),
                                       "by_collection": {}}
        cols = sorted({c["collection"] for c in per})
        for col in cols:
            sub = [c for c in per if c["collection"] == col]
            summary["systems"][sysname]["by_collection"][col] = aggregate(sub)
        ab = abstain[sysname]
        if ab:
            summary["systems"][sysname]["abstention"] = {
                "n": len(ab),
                "empty_rate": round(sum(1 for a in ab if a["empty"]) / len(ab), 4),
                "mean_results": round(sum(a["n_results"] for a in ab) / len(ab), 2),
                "mean_top_score": round(
                    sum(a["top_score"] or 0.0 for a in ab) / len(ab), 4),
            }

    return summary


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--cases", default=str(ROOT / "eval" / "retrieval_cases.jsonl"))
    ap.add_argument("--db", default="data/knowledge.sqlite3")
    ap.add_argument("--embeddings", default="data/embeddings")
    ap.add_argument("--mode", default="standard", choices=["fast", "standard", "deep"])
    ap.add_argument("--top-k", type=int, default=8)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--sydney-rerank", action="store_true",
                    help="also run the sydney_rerank_v1 quality pass column")
    ap.add_argument("--no-embeddings", action="store_true",
                    help="disable query embeddings (BM25-only both paths)")
    ap.add_argument("--out", default="", help="write full JSON summary here")
    args = ap.parse_args()

    summary = asyncio.run(run(args))

    print("\n=== retrieval recall eval ===")
    print(f"cases={summary['n_cases']} answerable={summary['n_answerable']} "
          f"mode={summary['mode']} elapsed={summary['elapsed_s']}s\n")
    header = f"{'system':<15}" + "".join(f"{m:>12}" for m in
             ("recall@5", "recall@8", "precision@8", "hit@8", "mrr"))
    print(header)
    for sysname, blk in summary["systems"].items():
        m = blk["overall"]
        print(f"{sysname:<15}{m['recall@5']:>12.3f}{m['recall@8']:>12.3f}"
              f"{m['precision@8']:>12.3f}{m['hit@8']:>12.3f}{m['mrr']:>12.3f}")
    if args.out:
        Path(args.out).write_text(json.dumps(summary, indent=2))
        print(f"\nwrote {args.out}")


if __name__ == "__main__":
    main()
