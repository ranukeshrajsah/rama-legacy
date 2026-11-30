#!/usr/bin/env python3
"""
Rama AI  — Contextual Sentiment Analysis

Three-class sparse multinomial logistic regression.
Standard library only.

Classes:
    positive
    neutral
    negative

V5.3 improvements:
    Soft clause polarity and explicit neutral cues
    Main-claim versus concessive-clause scope
    Attenuated and bounded opening/closing effects
    Group-aware contextual regularization
    Decision-margin and clause-level diagnostics
    Brier score, log loss, and expected calibration error

Retained V5.2 functionality:
    Contextual polarity lexicon
    Negation scope analysis
    Double-negation handling
    Directional contrast analysis
    Clause-level feature extraction
    Semantic pattern features
    Document-level sentiment direction
    Contextual feature explanations
    V4.5 model comparison compatibility
"""

import argparse
import csv
import json
import math
import os
import random
import re
import shutil
import sys
import tempfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path


VERSION = 53
ENGINE_NAME = "Rama AI"

LABELS = ("positive", "neutral", "negative")

DEFAULT_MODEL = "model0.json"

DEFAULT_DATA = "data0.tsv"
DEFAULT_FEEDBACK = "feedback/feedback0.tsv"


# ============================================================
# REGULAR EXPRESSIONS
# ============================================================

TOKEN_RE = re.compile(
    r"[^\W\d_]+(?:'[^\W\d_]+)?",
    re.UNICODE
)

SENTENCE_RE = re.compile(
    r"(?<=[.!?;])\s+|\n+"
)

CLAUSE_MARKER_RE = re.compile(
    r"\b(even\s+though|nevertheless|however|although|"
    r"whereas|despite|though|but|yet|while|and)\b",
    re.IGNORECASE
)


# ============================================================
# LABEL DEFINITIONS
# ============================================================

LABEL_ALIASES = {
    "positive": "positive",
    "pos": "positive",
    "1": "positive",

    "neutral": "neutral",
    "neu": "neutral",
    "0": "neutral",

    "negative": "negative",
    "neg": "negative",
    "-1": "negative",
}


# ============================================================
# LINGUISTIC DEFINITIONS
# ============================================================

NEGATORS = {
    "not", "no", "never", "neither", "nor",
    "hardly", "barely", "scarcely", "without",
    "cannot", "none", "nothing", "nowhere"
}

NEGATION_FILLERS = {
    "at", "all", "very", "really",
    "particularly", "especially", "actually",
    "even", "just", "too", "only", "merely",
    "necessarily", "entirely", "quite",
    "longer"
}

CONTRAST_WORDS = {
    "but", "however", "although", "though",
    "yet", "nevertheless", "whereas",
    "while", "despite", "even though"
}

NEGATION_BOUNDARIES = {
    "and", "or", "but", "however",
    "although", "though", "yet",
    "nevertheless", "whereas", "while",
    "despite", "with", "about", "for",
    "of", "in", "on", "at", "by",
    "from", "because", "since",
    "when", "where", "if", "unless",
    "than"
}

STOPWORDS = {
    "a", "an", "the", "and", "or", "but", "if",
    "of", "at", "by", "for", "from", "in", "into",
    "on", "onto", "to", "with", "as", "is", "am",
    "are", "was", "were", "be", "been", "being",
    "it", "its", "this", "that", "these", "those",
    "i", "me", "my", "we", "us", "our", "you",
    "your", "he", "him", "his", "she", "her",
    "they", "them", "their", "who", "which",
    "what", "when", "where", "how", "there",
    "here", "do", "does", "did", "have", "has",
    "had", "can", "could", "will", "would",
    "shall", "should", "may", "might", "must",
    "even"
}

CONTRACTIONS = {
    "can't": "can not",
    "cannot": "can not",
    "won't": "will not",
    "shan't": "shall not",
    "don't": "do not",
    "doesn't": "does not",
    "didn't": "did not",
    "isn't": "is not",
    "aren't": "are not",
    "wasn't": "was not",
    "weren't": "were not",
    "haven't": "have not",
    "hasn't": "has not",
    "hadn't": "had not",
    "wouldn't": "would not",
    "couldn't": "could not",
    "shouldn't": "should not",
    "mustn't": "must not",
}


# ============================================================
# V4.5 COMPATIBILITY DEFINITIONS
# ============================================================

# These sets reproduce V4.5's original extraction rules.
# They are intentionally separate from V5.2's expanded rules.

LEGACY_NEGATORS = {
    "not", "no", "never", "neither", "nor",
    "hardly", "barely", "scarcely", "without"
}

LEGACY_NEGATION_FILLERS = {
    "at", "all", "very", "really", "particularly",
    "especially", "actually", "even", "just", "too"
}

LEGACY_CONTRAST_WORDS = {
    "but", "however", "although", "though",
    "yet", "nevertheless", "whereas", "while"
}

LEGACY_STOPWORDS = {
    "a", "an", "the", "and", "or", "but", "if",
    "of", "at", "by", "for", "from", "in", "into",
    "on", "onto", "to", "with", "as", "is", "am",
    "are", "was", "were", "be", "been", "being",
    "it", "its", "this", "that", "these", "those",
    "i", "me", "my", "we", "us", "our", "you",
    "your", "he", "him", "his", "she", "her",
    "they", "them", "their", "who", "which",
    "what", "when", "where", "how", "there",
    "here", "do", "does", "did", "have", "has",
    "had", "can", "could", "will", "would",
    "shall", "should", "may", "might", "must"
}


# ============================================================
# SEMANTIC STRUCTURAL PATTERNS
# ============================================================

# These patterns identify constructions, not fixed sentiment labels.
# Their sentiment significance is learned from training data.

SEMANTIC_PATTERNS = [

    (
        "NO_LONGER_NEED",
        re.compile(
            r"\bno longer (?:need|have|want) to\b",
            re.I
        )
    ),

    (
        "NOTHING_TO_PROVE",
        re.compile(r"\bnothing to prove\b", re.I)
    ),

    (
        "NOTHING_TO_FEAR",
        re.compile(r"\bnothing to fear\b", re.I)
    ),

    (
        "WITHOUT_HAVING_TO",
        re.compile(
            r"\bwithout (?:having )?to\b",
            re.I
        )
    ),

    (
        "NOT_ONLY_BUT_ALSO",
        re.compile(
            r"\bnot only\b.{0,120}\bbut also\b",
            re.I | re.S
        )
    ),

    (
        "DESPITE_CONDITION",
        re.compile(
            r"\b(?:despite|although|even though)\b",
            re.I
        )
    ),

    (
        "REFRAME_AFTER_LOSS",
        re.compile(
            r"\b(?:loss|lost|failure|failed|mistake|mistakes)\b"
            r".{0,100}\b(?:learn|learned|learnt|found|discovered|"
            r"valuable|stronger|growth|meaning)\b",
            re.I
        )
    ),

    (
        "EXPECTATION_REVERSAL",
        re.compile(
            r"\b(?:expected|thought|believed|assumed)\b"
            r".{0,100}\b(?:instead|however|actually|turned out|rather)\b",
            re.I
        )
    ),

    (
        "IRONIC_JUST_WHAT_NEEDED",
        re.compile(r"\bjust what (?:i|we) needed\b", re.I)
    ),

    (
        "WOULD_CHOOSE_AGAIN",
        re.compile(
            r"\bwould choose (?:it|this|that|to) again\b",
            re.I
        )
    ),
]


# These are deliberately conservative, local neutrality cues. They do not
# decide the document label; they keep ordinary, expected, and balanced
# statements from being forced into positive or negative clause polarity.
NEUTRAL_CUE_PATTERNS = [
    ("average_or_ordinary", re.compile(
        r"\b(?:fairly\s+|pretty\s+|quite\s+)?(?:average|ordinary|standard|"
        r"typical|normal|routine|basic)\b", re.I)),
    ("acceptable_or_reasonable", re.compile(
        r"\b(?:acceptable|reasonable|satisfactory|adequate|passable)\b", re.I)),
    ("as_expected", re.compile(
        r"\b(?:as\s+expected|what\s+(?:i|we)\s+expected|"
        r"meets?\s+(?:(?:my|our|the)\s+expectations?|some\s+expectations?)|"
        r"works?\s+as\s+expected)\b", re.I)),
    ("ordinary_function", re.compile(
        r"\b(?:(?:does|performs?)\s+(?:what\s+)?(?:it|they)\s+"
        r"(?:is\s+)?(?:supposed\s+to|advertised\s+to)|"
        r"performs?\s+its\s+advertised\s+functions?|"
        r"arrived\s+on\s+time|support\s+answered\s+(?:my\s+|our\s+)?questions?)\b", re.I)),
    ("no_major_issue", re.compile(
        r"\bno\s+(?:major|serious|significant)\s+(?:problems?|issues?)\b", re.I)),
    ("nothing_exceptional", re.compile(
        r"\b(?:nothing\s+(?:special|outstanding|impressive)|"
        r"no\s+outstanding\s+(?:features?|qualities?)|"
        r"nothing\s+to\s+write\s+home\s+about)\b", re.I)),
    ("balanced_or_mixed", re.compile(
        r"\bneither\b.{0,80}\bnor\b|\b(?:some|a\s+few)\s+"
        r"(?:good|useful)\s+(?:points?|qualities?)\b.{0,100}"
        r"\b(?:drawbacks?|downsides?|issues?)\b", re.I)),
    ("straightforward", re.compile(
        r"\b(?:straightforward|unremarkable|nothing\s+special)\b", re.I)),
]

# A small set of explicit polarity phrases prevents a neutrality anchor from
# swallowing a clearly critical clause (for example, "falls short").
STRONG_NEGATIVE_CUE_RE = re.compile(
    r"\b(?:awful|terrible|horrible|disappoint(?:ing|ed)|poor|"
    r"falls?\s+short|could\s+be\s+better|(?:doesn['’]?t|does\s+not)\s+work|"
    r"not\s+worth|far\s+below|below[-\s]+average|"
    r"average\s+at\s+best|mediocre|unacceptable|unreasonable|"
    r"not\s+(?:acceptable|reasonable)|barely\s+acceptable)\b", re.I
)
NEGATED_NEGATIVE_CUE_RE = re.compile(
    r"\b(?:not|never|hardly)\b(?:\s+\w+){0,3}\s+"
    r"\b(?:awful|terrible|horrible|disappointing|poor|bad|mediocre)\b",
    re.I
)
STRONG_POSITIVE_CUE_RE = re.compile(
    r"\b(?:above[-\s]+average|better\s+than\s+(?:the\s+)?average)\b",
    re.I
)
CLEARLY_BELOW_AVERAGE_RE = re.compile(
    r"\b(?:below[-\s]+average|average\s+at\s+best|mediocre)\b", re.I
)
BALANCED_NEITHER_NOR_RE = re.compile(
    r"\bneither\b.{0,100}\bnor\b", re.I
)



# ============================================================
# GENERAL UTILITIES
# ============================================================

def timestamp():
    return datetime.now(timezone.utc).isoformat()


def normalize_label(value):
    value = str(value).strip().lower()

    if value not in LABEL_ALIASES:
        raise ValueError(
            f"Unknown sentiment label: {value!r}"
        )

    return LABEL_ALIASES[value]


def softmax(scores, temperature=1.0):
    """Numerically stable softmax."""

    if not math.isfinite(temperature) or temperature <= 0:
        raise ValueError(
            "Temperature must be finite and positive."
        )

    scaled = {
        label: score / temperature
        for label, score in scores.items()
    }

    if not scaled or not all(
        math.isfinite(value)
        for value in scaled.values()
    ):
        raise FloatingPointError(
            "Invalid or non-finite logits."
        )

    maximum = max(scaled.values())

    exponents = {
        label: math.exp(value - maximum)
        for label, value in scaled.items()
    }

    total = sum(exponents.values())

    if not math.isfinite(total) or total <= 0:
        raise FloatingPointError(
            "Softmax normalization failed."
        )

    return {
        label: value / total
        for label, value in exponents.items()
    }


def write_json(path, data):
    """Atomic JSON writing."""

    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)

    fd, temporary = tempfile.mkstemp(
        prefix=path.name + ".",
        suffix=".tmp",
        dir=str(path.parent)
    )

    try:
        with os.fdopen(
            fd, "w", encoding="utf-8"
        ) as handle:

            json.dump(
                data,
                handle,
                indent=2,
                ensure_ascii=False
            )

            handle.flush()
            os.fsync(handle.fileno())

        os.replace(temporary, path)

    except Exception:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise


def save_report(path, report):
    if path:
        write_json(path, report)
        print(f"\nReport saved: {path}")


# ============================================================
# DATASET MANAGEMENT
# ============================================================

def read_tsv(path, strict=False):
    """Read label<TAB>text or text<TAB>label."""

    path = Path(path)

    if not path.exists():
        raise FileNotFoundError(
            f"Dataset not found: {path}"
        )

    examples = []
    errors = []

    with path.open(
        "r",
        encoding="utf-8-sig",
        newline=""
    ) as handle:

        reader = csv.reader(
            handle,
            delimiter="\t",
            quotechar='"',
            strict=True
        )

        try:
            for line_number, row in enumerate(
                reader, start=1
            ):

                if not row or all(
                    not cell.strip() for cell in row
                ):
                    continue

                if (
                    len(row) == 2
                    and row[0].strip().lower()
                    in {"label", "sentiment"}
                    and row[1].strip().lower()
                    in {"text", "sentence"}
                ):
                    continue

                if len(row) != 2:
                    errors.append(
                        f"Line {line_number}: expected 2 columns, "
                        f"found {len(row)}."
                    )
                    continue

                first = row[0].strip().lower()
                second = row[1].strip().lower()

                if first in LABEL_ALIASES:
                    label = normalize_label(first)
                    text = row[1].strip()

                elif second in LABEL_ALIASES:
                    label = normalize_label(second)
                    text = row[0].strip()

                else:
                    errors.append(
                        f"Line {line_number}: no valid label found."
                    )
                    continue

                if not text:
                    errors.append(
                        f"Line {line_number}: empty text."
                    )
                    continue

                examples.append({
                    "label": label,
                    "text": text
                })

        except csv.Error as exc:
            errors.append(f"TSV parsing error: {exc}")

    if strict and errors:
        raise ValueError(
            f"{path}: {len(errors)} validation errors.\n"
            + "\n".join(errors[:20])
        )

    return examples, errors


def deduplicate_examples(examples):

    unique = {}

    for item in examples:

        text = " ".join(
            str(item["text"]).split()
        )

        key = text.casefold()
        label = normalize_label(item["label"])

        if key in unique:

            if unique[key]["label"] != label:
                raise ValueError(
                    "Conflicting labels for identical text:\n"
                    + text[:250]
                )

            continue

        unique[key] = {
            "label": label,
            "text": text
        }

    return list(unique.values())


def validate_files(paths):

    reports = []
    total_rows = 0
    total_errors = 0
    total_duplicates = 0

    for path in paths:

        print(f"\nInspecting: {path}")

        try:
            examples, errors = read_tsv(path)

        except Exception as exc:
            print(f"ERROR: {exc}")
            total_errors += 1
            continue

        counts = Counter(
            item["label"] for item in examples
        )

        seen = set()
        duplicates = 0

        for item in examples:

            key = " ".join(
                item["text"].split()
            ).casefold()

            if key in seen:
                duplicates += 1

            seen.add(key)

        print(f"Valid rows:       {len(examples)}")
        print(f"Malformed rows:   {len(errors)}")
        print(f"Duplicate rows:   {duplicates}")

        for label in LABELS:
            print(f"{label:10s}: {counts[label]}")

        for error in errors[:10]:
            print("WARNING:", error)

        total_rows += len(examples)
        total_errors += len(errors)
        total_duplicates += duplicates

        reports.append({
            "file": str(path),
            "valid_rows": len(examples),
            "errors": errors,
            "duplicates": duplicates,
            "class_counts": dict(counts)
        })

    report = {
        "created_at": timestamp(),
        "files": reports,
        "total_valid_rows": total_rows,
        "total_errors": total_errors,
        "total_duplicates": total_duplicates
    }

    print("\nVALIDATION SUMMARY")
    print("=" * 55)

    print(f"Files inspected: {len(paths)}")
    print(f"Valid rows:      {total_rows}")
    print(f"Errors:          {total_errors}")
    print(f"Duplicates:      {total_duplicates}")

    return report


def write_tsv(path, examples):

    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)

    with path.open(
        "w",
        encoding="utf-8",
        newline=""
    ) as handle:

        writer = csv.writer(
            handle,
            delimiter="\t",
            quoting=csv.QUOTE_MINIMAL
        )

        writer.writerow(["label", "text"])

        for item in examples:
            writer.writerow([
                item["label"],
                item["text"]
            ])


def stratified_split(
    examples,
    validation_ratio=0.15,
    test_ratio=0.15,
    seed=42
):

    if (
        validation_ratio < 0
        or test_ratio < 0
        or validation_ratio + test_ratio >= 1
    ):
        raise ValueError(
            "Invalid split ratios; both must be "
            "non-negative and total less than 1."
        )

    rng = random.Random(seed)

    groups = {
        label: []
        for label in LABELS
    }

    for item in examples:
        groups[normalize_label(item["label"])].append(item)

    train = []
    validation = []
    test = []

    for label, group in groups.items():

        group = list(group)
        rng.shuffle(group)

        count = len(group)

        n_val = round(count * validation_ratio)
        n_test = round(count * test_ratio)

        if count >= 3 and validation_ratio > 0:
            n_val = max(1, n_val)

        if count >= 3 and test_ratio > 0:
            n_test = max(1, n_test)

        while n_val + n_test >= count and count > 1:

            if n_test >= n_val and n_test > 0:
                n_test -= 1

            elif n_val > 0:
                n_val -= 1

            else:
                break

        validation.extend(group[:n_val])

        test.extend(
            group[n_val:n_val + n_test]
        )

        train.extend(group[n_val + n_test:])

    rng.shuffle(train)
    rng.shuffle(validation)
    rng.shuffle(test)

    return train, validation, test


def split_dataset(
    path,
    output_dir,
    validation_ratio,
    test_ratio,
    seed
):

    examples, _ = read_tsv(path, strict=True)
    examples = deduplicate_examples(examples)

    train, validation, test = stratified_split(
        examples,
        validation_ratio,
        test_ratio,
        seed
    )

    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)

    write_tsv(output / "train.tsv", train)
    write_tsv(output / "validation.tsv", validation)
    write_tsv(output / "test.tsv", test)

    print("\nDataset split completed.")

    print(f"Training:   {len(train)}")
    print(f"Validation: {len(validation)}")
    print(f"Testing:    {len(test)}")
    print(f"Output:     {output}")

    for label in LABELS:

        print(
            f"{label:10s} "
            f"train={sum(x['label'] == label for x in train):4d} "
            f"val={sum(x['label'] == label for x in validation):4d} "
            f"test={sum(x['label'] == label for x in test):4d}"
        )
        # ============================================================
# TEXT AND CONTEXT FEATURE EXTRACTION
# ============================================================

class FeatureExtractor:
    """Extract lexical, structural and clause-level features."""

    def __init__(self, max_ngram=3, negation_window=4):

        if max_ngram < 1 or negation_window < 1:
            raise ValueError(
                "Feature extractor parameters must be positive."
            )

        self.max_ngram = int(max_ngram)
        self.negation_window = int(negation_window)

    @staticmethod
    def normalize_text(text):

        text = str(text)
        text = text.replace("’", "'").replace("‘", "'")
        text = text.replace("\uFFFD", " ")
        text = text.lower()

        for contraction, expanded in CONTRACTIONS.items():

            text = re.sub(
                r"\b" + re.escape(contraction) + r"\b",
                expanded,
                text
            )

        text = re.sub(
            r"\b([a-z]+)n't\b",
            r"\1 not",
            text
        )

        return text

    @classmethod
    def tokenize(cls, text):
        return TOKEN_RE.findall(cls.normalize_text(text))

    @staticmethod
    def content_tokens(tokens):

        return [
            token
            for token in tokens
            if token not in STOPWORDS
            and token not in NEGATORS
            and token not in CONTRAST_WORDS
        ]

    def _split_sentences(self, text):

        return [
            sentence.strip()
            for sentence in SENTENCE_RE.split(text)
            if sentence.strip()
        ]

    def _split_clauses(self, sentence):

        text = str(sentence).strip()

        def make_clause(value, marker=None, role="plain"):
            tokens = TOKEN_RE.findall(value)
            if not tokens:
                return None
            return {
                "tokens": tokens,
                "marker": marker,
                "contrast_role": role
            }

        initial = re.match(
            r"^\s*(even\s+though|although|though|despite|while)\b",
            text,
            re.I
        )

        # In "Although X, Y", X is concessive and Y carries the main claim.
        if initial:
            comma = text.find(",", initial.end())
            if comma >= 0:
                marker = " ".join(initial.group(1).lower().split())
                left = make_clause(
                    text[initial.end():comma], role="concession"
                )
                right = make_clause(
                    text[comma + 1:], marker=marker, role="main"
                )
                result = [item for item in (left, right) if item]
                if result:
                    return result

        matches = list(CLAUSE_MARKER_RE.finditer(text))

        # "Not only ... but also ..." is additive, not a polarity pivot.
        additive = re.compile(
            r"\bnot\s+only\b.{0,160}\bbut\s+also\b", re.I
        )
        additive_spans = [m.span() for m in additive.finditer(text)]
        matches = [
            match for match in matches
            if not (
                match.group(0).lower() == "but"
                and any(a <= match.start() < b for a, b in additive_spans)
            )
        ]

        if not matches:
            clause = make_clause(text)
            return [clause] if clause else []

        clauses = []
        first = make_clause(text[:matches[0].start()])
        has_pre_marker_clause = bool(first)
        if first:
            clauses.append(first)

        for index, match in enumerate(matches):
            start = match.end()
            end = (
                matches[index + 1].start()
                if index + 1 < len(matches)
                else len(text)
            )
            marker = " ".join(match.group(0).lower().split())
            preceding_exists = bool(clauses)
            segment = text[start:end]

            # A trailing although/though/despite phrase is concessive; for
            # but/however/yet, the clause after the marker is the main claim.
            if marker == "and":
                role = "plain"
                clause_marker = None
            elif marker in {"although", "though", "despite", "even though"}:
                role = "concession" if preceding_exists else "main"
                clause_marker = marker
            else:
                role = "main"
                clause_marker = marker

            clause = make_clause(segment, marker=clause_marker, role=role)
            if clause:
                clauses.append(clause)

        if not clauses:
            clause = make_clause(text)
            return [clause] if clause else []

        # The clause before a contrast pivot is backgrounded. This lets the
        # document aggregator give the clause after "but/however" more weight.
        first_marker = matches[0].group(0).lower()
        if (
            has_pre_marker_clause
            and clauses
            and first_marker != "and"
            and first_marker not in {
            "although", "though", "despite", "even though"
            }
        ):
            clauses[0]["contrast_role"] = "background"

        return clauses

    # --------------------------------------------------------
    # NEGATION SCOPE
    # --------------------------------------------------------

    def _negated_positions(self, tokens):

        negation_counts = Counter()
        negation_sources = {}

        negator_positions = [
            i
            for i, token in enumerate(tokens)
            if token in NEGATORS
        ]

        for index in negator_positions:

            negator = tokens[index]

            # "Not only" is generally additive rather
            # than ordinary negative scope.

            if (
                negator == "not"
                and index + 1 < len(tokens)
                and tokens[index + 1] in {
                    "only", "just", "merely"
                }
            ):
                continue

            # Avoid treating "nothing more than" and
            # "nothing but" as ordinary negation.

            if (
                negator in {"nothing", "no"}
                and index + 1 < len(tokens)
            ):

                if (
                    tokens[index + 1] == "but"
                    or (
                        tokens[index + 1] == "more"
                        and index + 2 < len(tokens)
                        and tokens[index + 2] == "than"
                    )
                ):
                    continue

            collected = 0

            for j in range(index + 1, len(tokens)):

                following = tokens[j]

                if following in NEGATION_BOUNDARIES:
                    break

                # Preserve double-negation parity.
                if following in NEGATORS:

                    if following == "nor":
                        break

                    continue

                if (
                    following in NEGATION_FILLERS
                    or following in STOPWORDS
                ):
                    continue

                negation_counts[j] += 1

                negation_sources.setdefault(
                    j, []
                ).append(negator)

                collected += 1

                if collected >= self.negation_window:
                    break

        return (
            negation_counts,
            negator_positions,
            negation_sources
        )

    @staticmethod
    def _bucket_count(value):

        if value <= 1:
            return "1"

        if value <= 3:
            return "2_3"

        if value <= 6:
            return "4_6"

        return "7_PLUS"

    # --------------------------------------------------------
    # BASE AND STRUCTURAL FEATURES
    # --------------------------------------------------------

    def analyze(self, text):

        normalized = self.normalize_text(text)

        features = {}
        clauses_out = []

        sentence_texts = self._split_sentences(normalized)

        total_contrasts = 0
        total_negators = 0
        global_clause_index = 0

        def put(name, value=1.0):

            if not math.isfinite(float(value)):
                raise FloatingPointError(
                    f"Non-finite feature value: {name}"
                )

            if name in features:
                features[name] = max(
                    features[name],
                    float(value)
                )

            else:
                features[name] = float(value)

        for sentence_index, sentence in enumerate(sentence_texts):

            tokens = TOKEN_RE.findall(sentence)

            if not tokens:
                continue

            put(
                "SENTENCE_LENGTH:"
                + self._bucket_count(len(tokens))
            )

            if sentence_index == 0:
                put("SENTENCE_POSITION:first")

            if sentence_index == len(sentence_texts) - 1:
                put("SENTENCE_POSITION:last")

            if 0 < sentence_index < len(sentence_texts) - 1:
                put("SENTENCE_POSITION:middle")

            # Unigrams.

            for token in tokens:

                if (
                    token not in STOPWORDS
                    and token not in CONTRAST_WORDS
                ):
                    put(f"U:{token}")

            # N-grams.

            for n in range(2, self.max_ngram + 1):

                for i in range(len(tokens) - n + 1):

                    phrase = " ".join(tokens[i:i + n])

                    put(f"NGRAM{n}:{phrase}")

            # Clause segmentation.

            sentence_clauses = self._split_clauses(sentence)

            for clause_index, clause in enumerate(sentence_clauses):

                ctokens = clause["tokens"]

                ccontent = self.content_tokens(ctokens)

                marker = clause["marker"]
                contrast_role = clause.get("contrast_role", "plain")

                put(f"CLAUSE_CONTRAST_ROLE:{contrast_role}")

                if marker:

                    total_contrasts += 1

                    put(f"CONTRAST:{marker}")
                    put(f"CONTRAST_MARKER:{marker}")

                position = (
                    "first"
                    if clause_index == 0
                    else "last"
                    if clause_index == len(sentence_clauses) - 1
                    else "middle"
                )

                put(f"CLAUSE_POSITION:{position}")

                put(
                    "CLAUSE_LENGTH:"
                    + self._bucket_count(len(ctokens))
                )

                if ccontent:

                    put(f"CLAUSE_START:{ccontent[0]}")
                    put(f"CLAUSE_END:{ccontent[-1]}")

                # Negation scope.

                (
                    neg_counts,
                    negator_positions,
                    negation_sources
                ) = self._negated_positions(ctokens)

                total_negators += len(negator_positions)

                if negator_positions:
                    put("CLAUSE_HAS_NEGATION")

                if len(negator_positions) >= 2:

                    put("NEGATION_PATTERN:multiple_in_clause")
                    put("NEGATOR_COUNT:2_PLUS")

                for npos in negator_positions:

                    negator = ctokens[npos]

                    put(f"NEGATOR:{negator}")

                    if (
                        negator == "not"
                        and npos + 1 < len(ctokens)
                        and ctokens[npos + 1] in {
                            "only", "just", "merely"
                        }
                    ):
                        put("NEGATION_IDIOM:not_only_or_just")

                for target_index, scope_count in neg_counts.items():

                    target = ctokens[target_index]

                    put(f"NEG_SCOPE:{target}")

                    for source_negator in negation_sources.get(
                        target_index, []
                    ):

                        put(
                            f"NEG_PAIR:{source_negator}>{target}"
                        )

                    if scope_count >= 2:
                        put(f"DOUBLE_NEGATION_TARGET:{target}")

                if negator_positions:

                    put(
                        "NEGATION_SCOPE_LENGTH:"
                        + self._bucket_count(len(neg_counts))
                    )

                # Preserve clause structure for the contextual engine.

                clauses_out.append({

                    "tokens": ctokens,

                    "negated": {
                        str(k): int(v)
                        for k, v in neg_counts.items()
                    },

                    "negation_sources": {
                        str(k): list(v)
                        for k, v in negation_sources.items()
                    },

                    "marker": marker,

                    "contrast_role": contrast_role,

                    "text": " ".join(ctokens),

                    "sentence_index": sentence_index,

                    "clause_index": clause_index,

                    "global_index": global_clause_index,
                })

                global_clause_index += 1

            # Directional contrast features.

            for clause_index, clause in enumerate(sentence_clauses):

                marker = clause.get("marker")

                if not marker or clause_index == 0:
                    continue

                left_tokens = self.content_tokens(
                    sentence_clauses[clause_index - 1]["tokens"]
                )[-3:]

                right_tokens = self.content_tokens(
                    clause["tokens"]
                )[:3]

                for token in left_tokens:
                    put(f"CONTRAST_LEFT:{token}")

                for token in right_tokens:
                    put(f"CONTRAST_RIGHT:{token}")

                for left_token in left_tokens:

                    for right_token in right_tokens:

                        put(
                            f"CONTRAST_PAIR:{left_token}>{right_token}"
                        )

                if left_tokens and right_tokens:

                    put(
                        "CONTRAST_HAS_BOTH_SIDES:"
                        + marker.replace(" ", "_")
                    )

        # Semantic structural patterns.

        for name, pattern in SEMANTIC_PATTERNS:

            if pattern.search(normalized):
                put(f"PATTERN:{name}")

        # Document-level structural features.

        sentence_count = len(sentence_texts)
        clause_count = len(clauses_out)

        put(
            "DOC_SENTENCE_COUNT:"
            + self._bucket_count(sentence_count)
        )

        put(
            "DOC_CLAUSE_COUNT:"
            + self._bucket_count(clause_count)
        )

        if total_contrasts:

            put("DOC_HAS_CONTRAST")

            put(
                "DOC_CONTRAST_COUNT:"
                + self._bucket_count(total_contrasts)
            )

        if total_negators:

            put("DOC_HAS_NEGATION")

            put(
                "DOC_NEGATION_COUNT:"
                + self._bucket_count(total_negators)
            )

        if "?" in text:
            put("DOC_HAS_QUESTION")

        if "!" in text:
            put("DOC_HAS_EXCLAMATION")

        token_count = len(
            TOKEN_RE.findall(normalized)
        )

        if token_count > 250:
            put("DOC_LENGTH:long")

        elif token_count > 60:
            put("DOC_LENGTH:medium")

        else:
            put("DOC_LENGTH:short")

        return features, clauses_out

    def to_dict(self):

        return {
            "max_ngram": self.max_ngram,
            "negation_window": self.negation_window,
            "feature_schema": "rama_contextual_features_v2"
        }

    @classmethod
    def from_dict(cls, data):

        data = data or {}

        schema = data.get(
            "feature_schema",
            "rama_contextual_features_v1"
        )
        if schema not in {
            "rama_contextual_features_v1",
            "rama_contextual_features_v2"
        }:

            raise ValueError(
                f"Unsupported feature schema: {schema!r}."
            )

        return cls(
            int(data.get("max_ngram", 3)),
            int(data.get("negation_window", 4))
        )


# ============================================================
# TRAINING-DERIVED WEAK POLARITY LEXICON
# ============================================================

class WeakPolarityLexicon:
    """
    Smoothed document-frequency lexicon learned from
    labelled training examples.

    It supplies weak clause-level sentiment cues.

    It does not directly assign the final document sentiment.

    Training documents use leave-one-document-out estimates.
    """

    def __init__(
        self,
        counts=None,
        class_docs=None,
        alpha=0.5
    ):

        self.counts = {
            label: dict((counts or {}).get(label, {}))
            for label in LABELS
        }

        self.class_docs = {
            label: int(
                (class_docs or {}).get(label, 0)
            )
            for label in LABELS
        }

        self.alpha = float(alpha)

        self.vocabulary_size = max(
            1,
            len({
                token
                for label in LABELS
                for token in self.counts[label]
            })
        )

    @classmethod
    def build(cls, examples, extractor, alpha=0.5):

        counts = {
            label: Counter()
            for label in LABELS
        }

        class_docs = Counter()

        for item in examples:

            label = normalize_label(item["label"])

            tokens = set(
                extractor.content_tokens(
                    extractor.tokenize(item["text"])
                )
            )

            class_docs[label] += 1

            counts[label].update(tokens)

        return cls(
            {
                label: dict(counts[label])
                for label in LABELS
            },
            class_docs,
            alpha
        )

    def token_log_scores(
        self,
        token,
        exclude_label=None,
        exclude_tokens=None
    ):

        exclude_tokens = exclude_tokens or set()

        rates = {}

        for label in LABELS:
            removed_doc = int(exclude_label == label)
            docs = max(0, self.class_docs[label] - removed_doc)
            removed_token = int(
                exclude_label == label and token in exclude_tokens
            )
            df = max(
                0,
                int(self.counts[label].get(token, 0)) - removed_token
            )

            # Document-frequency rates avoid multiplying the class prior
            # into every word. That old behavior made clause polarity reflect
            # dataset imbalance even when a cue was shared by all classes.
            rates[label] = (
                (df + self.alpha)
                / max(docs + 2.0 * self.alpha, 1e-12)
            )

        baseline = sum(rates.values()) / len(LABELS)
        baseline = max(baseline, 1e-12)
        return {
            label: math.log(max(rates[label], 1e-12) / baseline)
            for label in LABELS
        }

    def to_dict(self):

        return {
            "counts": self.counts,
            "class_docs": self.class_docs,
            "alpha": self.alpha,
            "vocabulary_size": self.vocabulary_size
        }

    @classmethod
    def from_dict(cls, data):

        if not data:
            return cls()

        lexicon = cls(
            data.get("counts"),
            data.get("class_docs"),
            data.get("alpha", 0.5)
        )

        saved_vocab = int(
            data.get(
                "vocabulary_size",
                lexicon.vocabulary_size
            )
        )

        lexicon.vocabulary_size = max(
            1, saved_vocab
        )

        return lexicon
    # ============================================================
# METRICS
# ============================================================

def calculate_metrics(examples, predictor):

    confusion = {
        actual: {
            predicted: 0
            for predicted in LABELS
        }
        for actual in LABELS
    }

    correct = 0
    probability_rows = []

    for item in examples:

        actual = normalize_label(item["label"])

        prediction = predictor(item["text"])
        predicted = prediction["label"]

        confusion[actual][predicted] += 1

        correct += int(actual == predicted)

        probabilities = prediction.get("probabilities")
        if (
            isinstance(probabilities, dict)
            and all(label in probabilities for label in LABELS)
        ):
            values = {
                label: float(probabilities[label]) for label in LABELS
            }
            if (
                all(math.isfinite(value) and value >= 0 for value in values.values())
                and abs(sum(values.values()) - 1.0) <= 1e-5
            ):
                probability_rows.append((actual, values))

    total = len(examples)

    if not total:
        raise ValueError(
            "Cannot evaluate an empty dataset."
        )

    classes = {}

    for label in LABELS:

        tp = confusion[label][label]

        fp = sum(
            confusion[actual][label]
            for actual in LABELS
            if actual != label
        )

        fn = sum(
            confusion[label][predicted]
            for predicted in LABELS
            if predicted != label
        )

        precision = (
            tp / (tp + fp)
            if tp + fp else 0.0
        )

        recall = (
            tp / (tp + fn)
            if tp + fn else 0.0
        )

        f1 = (
            2 * precision * recall / (precision + recall)
            if precision + recall else 0.0
        )

        classes[label] = {
            "precision": precision,
            "recall": recall,
            "f1": f1,
            "support": sum(confusion[label].values())
        }

    probability_metrics = None
    if probability_rows:
        nll = 0.0
        brier = 0.0
        bins = [
            {"count": 0, "confidence": 0.0, "accuracy": 0.0}
            for _ in range(10)
        ]
        for actual, probabilities in probability_rows:
            nll -= math.log(max(probabilities[actual], 1e-15))
            brier += sum(
                (probabilities[label] - float(label == actual)) ** 2
                for label in LABELS
            )
            predicted = max(LABELS, key=lambda label: probabilities[label])
            confidence = probabilities[predicted]
            bucket_index = min(9, int(confidence * 10))
            bucket = bins[bucket_index]
            bucket["count"] += 1
            bucket["confidence"] += confidence
            bucket["accuracy"] += float(predicted == actual)

        total_probabilities = len(probability_rows)
        ece = 0.0
        for bucket in bins:
            if bucket["count"]:
                mean_confidence = bucket["confidence"] / bucket["count"]
                mean_accuracy = bucket["accuracy"] / bucket["count"]
                ece += (
                    bucket["count"] / total_probabilities
                ) * abs(mean_confidence - mean_accuracy)

        probability_metrics = {
            "examples": total_probabilities,
            "negative_log_likelihood": nll / total_probabilities,
            "multiclass_brier_score": brier / total_probabilities,
            "expected_calibration_error_10_bins": ece
        }

    return {
        "accuracy": correct / total,

        "macro_f1": sum(
            classes[label]["f1"]
            for label in LABELS
        ) / len(LABELS),

        "classes": classes,

        "confusion_matrix": confusion,

        "examples": total,

        "probability_metrics": probability_metrics
    }


# ============================================================
# RAMA AI V5.3 LEARNING ENGINE
# ============================================================

class RamaAI:

    def __init__(
        self,
        learning_rate=0.01,
        regularization=0.001,
        batch_size=32,
        epochs=40,
        seed=52,
        feedback_path=DEFAULT_FEEDBACK
    ):

        if (
            not math.isfinite(learning_rate)
            or learning_rate <= 0
        ):
            raise ValueError(
                "learning_rate must be finite and positive."
            )

        if (
            not math.isfinite(regularization)
            or regularization < 0
        ):
            raise ValueError(
                "regularization must be finite and non-negative."
            )

        if batch_size < 1 or epochs < 1:
            raise ValueError(
                "batch_size and epochs must be positive."
            )

        self.learning_rate = float(learning_rate)
        self.regularization = float(regularization)

        self.batch_size = int(batch_size)
        self.epochs = int(epochs)
        self.seed = int(seed)

        self.feedback_path = str(feedback_path)

        self.extractor = FeatureExtractor()
        self.lexicon = WeakPolarityLexicon()

        self.weights = {
            label: {}
            for label in LABELS
        }

        self.bias = {
            label: 0.0
            for label in LABELS
        }

        self.feedback_count = 0

        self.is_trained = False
        self.last_metrics = {}

        self.temperature = 1.0
        self.is_calibrated = False

    # --------------------------------------------------------
    # CONTEXTUAL FEATURE CONSTRUCTION
    # --------------------------------------------------------

    def _features_from_analysis(
        self,
        base_features,
        clauses,
        exclude_label=None,
        exclude_tokens=None
    ):

        features = dict(base_features)
        clause_results = []
        exclude_tokens = exclude_tokens or set()

        for clause in clauses:
            tokens = clause["tokens"]
            clause_text = clause.get("text", " ".join(tokens))
            negated_map = {
                int(key): int(value)
                for key, value in clause.get("negated", {}).items()
            }
            token_scores = []
            known_tokens = []

            for index, token in enumerate(tokens):
                if token in STOPWORDS or token in NEGATORS:
                    continue
                if not any(
                    token in self.lexicon.counts[label]
                    for label in LABELS
                ):
                    continue

                scores = self.lexicon.token_log_scores(
                    token,
                    exclude_label=exclude_label,
                    exclude_tokens=exclude_tokens
                )
                if negated_map.get(index, 0) % 2:
                    scores = dict(scores)
                    scores["positive"], scores["negative"] = (
                        scores["negative"], scores["positive"]
                    )
                token_scores.append(scores)
                known_tokens.append(token)

            neutral_cues = [
                name for name, pattern in NEUTRAL_CUE_PATTERNS
                if pattern.search(clause_text)
            ]
            average_cue_exception = bool(
                STRONG_NEGATIVE_CUE_RE.search(clause_text)
                or STRONG_POSITIVE_CUE_RE.search(clause_text)
            )
            if average_cue_exception:
                neutral_cues = [
                    cue for cue in neutral_cues
                    if cue != "average_or_ordinary"
                ]
            strong_negative = bool(
                STRONG_NEGATIVE_CUE_RE.search(clause_text)
                and not NEGATED_NEGATIVE_CUE_RE.search(clause_text)
            )
            strong_positive = bool(
                STRONG_POSITIVE_CUE_RE.search(clause_text)
            )

            if token_scores:
                average_scores = {
                    label: sum(item[label] for item in token_scores)
                    / len(token_scores)
                    for label in LABELS
                }
            else:
                average_scores = {label: 0.0 for label in LABELS}

            # In "neither helpful nor disappointing", the two valenced
            # terms are explicitly negated/balanced. Do not let the negative
            # word alone override the construction.
            if BALANCED_NEITHER_NOR_RE.search(clause_text):
                balanced_polarity = (
                    average_scores["positive"]
                    + average_scores["negative"]
                ) / 2.0
                average_scores["positive"] = balanced_polarity
                average_scores["negative"] = balanced_polarity
                strong_negative = False

            # Neutral phrases provide a modest local prior. Explicitly
            # positive or negative constructions override the generic anchor.
            if strong_positive:
                average_scores["positive"] += 1.40
            if neutral_cues and not strong_negative and not strong_positive:
                average_scores["neutral"] += min(
                    1.25, 0.80 + 0.15 * (len(neutral_cues) - 1)
                )
            elif strong_negative:
                average_scores["negative"] += (
                    1.70
                    if CLEARLY_BELOW_AVERAGE_RE.search(clause_text)
                    else 0.85
                )

            has_evidence = bool(
                token_scores or neutral_cues or strong_negative or strong_positive
            )
            if has_evidence:
                cue_probabilities = softmax(average_scores, temperature=1.8)
                ranked = sorted(
                    cue_probabilities.items(),
                    key=lambda item: item[1],
                    reverse=True
                )
                top_label, top_probability = ranked[0]
                runner_up_probability = ranked[1][1]
                margin = top_probability - runner_up_probability

                # Weak or tied lexical evidence is neutral/uncertain, not a
                # forced positive class merely because it appears first.
                tone = (
                    top_label
                    if top_probability >= 0.43 and margin >= 0.045
                    else "neutral"
                )
                confidence = top_probability
                confidence_level = (
                    "high" if confidence >= 0.70
                    else "medium" if confidence >= 0.50
                    else "low"
                )
            else:
                cue_probabilities = None
                tone = None
                confidence = None
                confidence_level = "unknown"

            clause_results.append({
                "tone": tone,
                "probabilities": cue_probabilities,
                "marker": clause.get("marker"),
                "contrast_role": clause.get("contrast_role", "plain"),
                "text": clause_text,
                "confidence": confidence,
                "confidence_level": confidence_level,
                "known_tokens": known_tokens,
                "neutral_cues": neutral_cues
            })

        valid = [
            item for item in clause_results
            if item["tone"] is not None and item["probabilities"] is not None
        ]

        if valid:
            # Keep sentiment evidence continuous: one isolated positive or
            # negative cue must not create a full-strength categorical bit.
            total = len(valid)
            for label in LABELS:
                mean_probability = sum(
                    item["probabilities"][label] for item in valid
                ) / total
                features[f"CTX_CLAUSE_SCORE:{label}"] = (
                    mean_probability - (1.0 / 3.0)
                )

            features["CTX_CLAUSE_MEAN_CONFIDENCE"] = (
                sum(max(item["probabilities"].values()) for item in valid)
                / total
                - (1.0 / 3.0)
            )

            cue_names = Counter(
                cue for item in valid for cue in item["neutral_cues"]
            )
            for cue, count in cue_names.items():
                features[f"CTX_NEUTRAL_CUE:{cue}"] = count / total

            # Concessive/background clauses are informative, but the main
            # claim after a contrast marker receives a modestly larger share.
            role_weight = {
                "main": 1.25,
                "background": 0.75,
                "concession": 0.75,
                "plain": 1.0
            }
            weighted_total = sum(
                role_weight.get(item["contrast_role"], 1.0)
                for item in valid
            )
            doc_probabilities = {
                label: sum(
                    item["probabilities"][label]
                    * role_weight.get(item["contrast_role"], 1.0)
                    for item in valid
                ) / weighted_total
                for label in LABELS
            }

            for label in LABELS:
                features[f"CTX_DOC_PROPORTION:{label}"] = (
                    doc_probabilities[label]
                )

            mixedness = 1.0 - max(doc_probabilities.values())
            features["CTX_DOC_TONE:mixed"] = mixedness
            features["CTX_DOC_CUE_COVERAGE"] = min(
                1.0, len(valid) / max(len(clauses), 1)
            )
            polarity_mass = (
                doc_probabilities["positive"]
                + doc_probabilities["negative"]
            )
            if polarity_mass > 1e-12:
                features["CTX_DOC_POLARITY_BALANCE"] = (
                    1.0
                    - abs(
                        doc_probabilities["positive"]
                        - doc_probabilities["negative"]
                    ) / polarity_mass
                )

            first = valid[0]
            last = valid[-1]
            # Position features are deliberately attenuated: beginning and
            # ending cues can inform the model but cannot dominate a review.
            for label in LABELS:
                if first["probabilities"]:
                    features[f"CTX_DOC_OPENING:{label}"] = (
                        first["probabilities"][label] * 0.10
                    )
                if last["probabilities"]:
                    features[f"CTX_DOC_CLOSING:{label}"] = (
                        last["probabilities"][label] * 0.10
                    )

            first_tone = first["tone"]
            last_tone = last["tone"]
            if first_tone != last_tone:
                features[
                    f"CTX_DOC_DIRECTION:{first_tone}_to_{last_tone}"
                ] = 0.10

            # Summarize tone by rhetorical role for contrast-scope diagnostics.
            for role in ("main", "background", "concession"):
                role_items = [
                    item for item in valid
                    if item["contrast_role"] == role
                ]
                if not role_items:
                    continue
                for label in LABELS:
                    features[f"CTX_{role.upper()}_TONE:{label}"] = sum(
                        item["probabilities"][label] for item in role_items
                    ) / len(role_items)

            transitions = Counter()
            contrast_transitions = Counter()
            transition_total = 0
            for previous, current in zip(clause_results, clause_results[1:]):
                if (
                    previous["tone"] is None
                    or current["tone"] is None
                ):
                    continue
                transition = f"{previous['tone']}_to_{current['tone']}"
                transitions[transition] += 1
                transition_total += 1
                if current.get("marker"):
                    marker = current["marker"].replace(" ", "_")
                    contrast_transitions[f"{marker}:{transition}"] += 1

            if transition_total:
                for transition, count in transitions.items():
                    features[f"CTX_TRANSITION:{transition}"] = (
                        count / transition_total
                    )
                for transition, count in contrast_transitions.items():
                    features[f"CTX_CONTRAST_TRANSITION:{transition}"] = (
                        count / transition_total
                    )

        return features, clause_results

    # --------------------------------------------------------
    # FEATURE EXTRACTION INTERFACE
    # --------------------------------------------------------

    def _extract_features(
        self,
        text,
        exclude_label=None,
        exclude_tokens=None
    ):

        base, clauses = self.extractor.analyze(text)

        features, diagnostics = self._features_from_analysis(
            base,
            clauses,
            exclude_label=exclude_label,
            exclude_tokens=exclude_tokens
        )

        return features, diagnostics, clauses

    # --------------------------------------------------------
    # CLASS SCORING
    # --------------------------------------------------------

    @staticmethod
    def _balanced_polarity_prior(features):
        """Small neutral prior for reviews with balanced, covered polarity."""
        balance = max(
            0.0, min(1.0, float(features.get("CTX_DOC_POLARITY_BALANCE", 0.0)))
        )
        coverage = max(
            0.0, min(1.0, float(features.get("CTX_DOC_CUE_COVERAGE", 0.0)))
        )
        polarity_mass = (
            float(features.get("CTX_DOC_PROPORTION:positive", 0.0))
            + float(features.get("CTX_DOC_PROPORTION:negative", 0.0))
        )

        if balance <= 0.55 or coverage < 0.40 or polarity_mass < 0.35:
            strength = 0.0
        else:
            balance_factor = (balance - 0.55) / 0.45
            coverage_factor = min(1.0, coverage / 0.65)
            polarity_factor = min(1.0, polarity_mass / 0.65)
            strength = 1.20 * balance_factor * coverage_factor * polarity_factor

        return {
            "positive": -0.5 * strength,
            "neutral": strength,
            "negative": -0.5 * strength
        }

    def score(self, features):

        scores = {}

        for label in LABELS:

            value = self.bias[label]
            weights = self.weights[label]

            for feature, feature_value in features.items():

                value += (
                    weights.get(feature, 0.0)
                    * feature_value
                )

            value += self._balanced_polarity_prior(features)[label]

            if not math.isfinite(value):
                raise FloatingPointError(
                    "Model produced a non-finite logit."
                )

            scores[label] = value

        return scores

    # --------------------------------------------------------
    # PREDICTION
    # --------------------------------------------------------

    def predict_proba(self, text, calibrated=True):

        features, _, _ = self._extract_features(text)

        scores = self.score(features)

        temperature = (
            self.temperature
            if calibrated and self.is_calibrated
            else 1.0
        )

        return softmax(scores, temperature)

    def predict(self, text):

        probabilities = self.predict_proba(text)

        label = max(
            probabilities,
            key=probabilities.get
        )

        return {
            "label": label,
            "probabilities": probabilities,
            "confidence": probabilities[label],
            "confidence_is_calibrated": self.is_calibrated
        }

    # --------------------------------------------------------
    # FEATURE EXPLANATION
    # --------------------------------------------------------

    def explain(self, text, limit=30):

        features, context_diagnostics, clauses = (
            self._extract_features(text)
        )

        scores = self.score(features)

        probabilities = softmax(
            scores,
            self.temperature if self.is_calibrated else 1.0
        )

        balanced_prior = self._balanced_polarity_prior(features)
        contributions = {}

        for label in LABELS:

            items = [{
                "feature": "BIAS",
                "value": 1.0,
                "weight": self.bias[label],
                "contribution": self.bias[label],
                "known": True,
                "kind": "intercept"
            }]
            if balanced_prior[label]:
                items.append({
                    "feature": "BALANCED_POLARITY_PRIOR",
                    "value": features.get("CTX_DOC_POLARITY_BALANCE", 0.0),
                    "weight": balanced_prior[label],
                    "contribution": balanced_prior[label],
                    "known": True,
                    "kind": "rule"
                })

            for feature, value in features.items():

                weight = self.weights[label].get(
                    feature, 0.0
                )

                items.append({
                    "feature": feature,
                    "value": value,
                    "weight": weight,
                    "contribution": weight * value,
                    "known": feature in self.weights[label],
                    "kind": "feature"
                })

            items.sort(
                key=lambda item: abs(item["contribution"]),
                reverse=True
            )

            contributions[label] = items[:limit]

        known = sum(
            any(
                feature in self.weights[label]
                for label in LABELS
            )
            for feature in features
        )

        contextual = [
            name
            for name in features
            if name.startswith((
                "CTX_",
                "PATTERN:",
                "NEG_",
                "NEG:",
                "NEGATOR:",
                "CONTRAST_",
                "CONTRAST:",
                "CLAUSE_",
                "DOC_"
            ))
        ]

        ranked_labels = sorted(
            probabilities,
            key=probabilities.get,
            reverse=True
        )
        predicted_label = ranked_labels[0]
        runner_up = ranked_labels[1]
        margin_contributions = [{
            "feature": "BIAS",
            "contribution": (
                self.bias[predicted_label] - self.bias[runner_up]
            )
        }, {
            "feature": "BALANCED_POLARITY_PRIOR",
            "contribution": (
                balanced_prior[predicted_label] - balanced_prior[runner_up]
            )
        }]
        for feature, value in features.items():
            margin_contributions.append({
                "feature": feature,
                "contribution": (
                    self.weights[predicted_label].get(feature, 0.0)
                    - self.weights[runner_up].get(feature, 0.0)
                ) * value
            })
        margin_contributions.sort(
            key=lambda item: abs(item["contribution"]),
            reverse=True
        )

        return {
            "prediction": predicted_label,

            "probabilities": probabilities,
            "scores": scores,

            "features_extracted": len(features),
            "features_known": known,
            "features_unknown": len(features) - known,
            "feature_coverage": (
                known / len(features) if features else 0.0
            ),

            "contextual_features": len(contextual),

            "contributions": contributions,
            "runner_up": runner_up,
            "decision_margin": (
                probabilities[predicted_label] - probabilities[runner_up]
            ),
            "margin_contributions": margin_contributions[:limit],

            "context_diagnostics": context_diagnostics,

            "clauses_analyzed": len(clauses),

            "calibration": (
                "validation-fitted"
                if self.is_calibrated
                else "uncalibrated"
            )
        }

    # --------------------------------------------------------
    # FEATURE CACHING
    # --------------------------------------------------------

    def _cache_examples(
        self,
        examples,
        leave_one_out=False
    ):

        cached = []

        for item in examples:

            base, clauses = self.extractor.analyze(
                item["text"]
            )

            own_tokens = set(
                self.extractor.content_tokens(
                    self.extractor.tokenize(item["text"])
                )
            )

            features, _ = self._features_from_analysis(
                base,
                clauses,

                exclude_label=(
                    item["label"]
                    if leave_one_out else None
                ),

                exclude_tokens=(
                    own_tokens
                    if leave_one_out else None
                )
            )

            cached.append({
                "label": item["label"],
                "features": features
            })

        return cached

    # --------------------------------------------------------
    # LOSS FUNCTION
    # --------------------------------------------------------

    def _feature_regularization_strength(self, feature):
        """Use stronger shrinkage for contextual/position-only signals."""
        if feature.startswith((
            "CTX_DOC_OPENING:",
            "CTX_DOC_CLOSING:",
            "CTX_DOC_DIRECTION:"
        )):
            return max(0.02, self.regularization * 20.0)
        if feature.startswith(("CTX_", "CLAUSE_CONTRAST_ROLE:")):
            return max(0.0025, self.regularization * 5.0)
        return self.regularization

    @staticmethod
    def _constrain_feature_weight(feature, value):
        """Bound the maximum logit effect of opening/closing cues."""
        if feature.startswith((
            "CTX_DOC_OPENING:",
            "CTX_DOC_CLOSING:",
            "CTX_DOC_DIRECTION:"
        )):
            return max(-0.75, min(0.75, value))
        return value

    def _loss_cached(
        self,
        examples,
        include_regularization=True
    ):

        if not examples:
            return 0.0

        total = 0.0

        for item in examples:

            probabilities = softmax(
                self.score(item["features"])
            )

            total -= math.log(
                max(
                    probabilities[item["label"]],
                    1e-15
                )
            )

        total /= len(examples)

        if include_regularization:

            penalty = sum(
                self._feature_regularization_strength(feature)
                * weight * weight
                for label in LABELS
                for feature, weight in self.weights[label].items()
            )

            total += 0.5 * penalty

        return total

    # --------------------------------------------------------
    # MAIN TRAINING FUNCTION
    # --------------------------------------------------------

    def fit(
        self,
        train_examples,
        validation_examples=None,
        continue_training=False,
        calibrate=True,
        calibration_examples=None
    ):

        train_examples = deduplicate_examples(
            train_examples
        )

        validation_examples = deduplicate_examples(
            validation_examples or []
        )

        calibration_examples = deduplicate_examples(
            calibration_examples or []
        )

        # Prevent exact-text leakage between datasets.

        train_keys = {
            " ".join(x["text"].split()).casefold()
            for x in train_examples
        }

        validation_keys = {
            " ".join(x["text"].split()).casefold()
            for x in validation_examples
        }

        calibration_keys = {
            " ".join(x["text"].split()).casefold()
            for x in calibration_examples
        }

        if train_keys & validation_keys:

            raise ValueError(
                "Training and validation datasets overlap; "
                "split them before training."
            )

        if calibration_examples and (
            train_keys & calibration_keys
            or validation_keys & calibration_keys
        ):

            raise ValueError(
                "Calibration data must be separate from "
                "training and validation data."
            )

        if not train_examples:
            raise ValueError("Training dataset is empty.")

        counts = Counter(
            item["label"]
            for item in train_examples
        )

        for label in LABELS:

            if counts[label] == 0:
                raise ValueError(
                    f"Training data contains no {label} examples."
                )

        # Build a new training-derived lexicon.

        if (
            not continue_training
            or not self.lexicon.class_docs
        ):

            print(
                "\nBuilding training-derived contextual lexicon..."
            )

            self.lexicon = WeakPolarityLexicon.build(
                train_examples,
                self.extractor
            )

        else:

            print(
                "\nContinuing with the saved contextual lexicon."
            )

        # Extract and cache training features.

        print(
            "Caching sparse lexical and contextual features..."
        )

        parsed_train = self._cache_examples(
            train_examples,
            leave_one_out=not continue_training
        )

        parsed_val = self._cache_examples(
            validation_examples,
            leave_one_out=False
        )

        print(
            f"Cached training examples: {len(parsed_train)}"
        )

        print(
            f"Cached validation examples: {len(parsed_val)}"
        )

        if not continue_training:

            self.weights = {
                label: {}
                for label in LABELS
            }

            self.bias = {
                label: 0.0
                for label in LABELS
            }

        self.temperature = 1.0
        self.is_calibrated = False

        rng = random.Random(self.seed)

        best_loss = float("inf")
        best_weights = None
        best_bias = None

        patience = 5
        stale_epochs = 0
        history = []

        # Mini-batch training.

        for epoch in range(1, self.epochs + 1):

            rng.shuffle(parsed_train)

            for start in range(
                0,
                len(parsed_train),
                self.batch_size
            ):

                batch = parsed_train[
                    start:start + self.batch_size
                ]

                gradients = {
                    label: Counter()
                    for label in LABELS
                }

                bias_gradients = {
                    label: 0.0
                    for label in LABELS
                }

                for item in batch:

                    probabilities = softmax(
                        self.score(item["features"])
                    )

                    target = item["label"]

                    for label in LABELS:

                        error = probabilities[label] - (
                            1.0 if label == target else 0.0
                        )

                        bias_gradients[label] += error

                        for feature, value in item["features"].items():

                            gradients[label][feature] += (
                                error * value
                            )

                scale = 1.0 / len(batch)

                max_regularization = max(
                    self._feature_regularization_strength(feature)
                    for item in batch
                    for feature in item["features"]
                )

                if self.learning_rate * max_regularization > 1.0:
                    raise ValueError(
                        "learning_rate * feature regularization "
                        "must not exceed 1."
                    )

                for label in LABELS:

                    self.bias[label] -= (
                        self.learning_rate
                        * bias_gradients[label]
                        * scale
                    )

                    weights = self.weights[label]

                    touched = set(gradients[label])

                    # Gradient update for active features.

                    for feature in touched:

                        old = weights.get(
                            feature, 0.0
                        )

                        new = old - self.learning_rate * (
                            gradients[label][feature] * scale
                            + self._feature_regularization_strength(feature)
                            * old
                        )
                        if not math.isfinite(new):
                            raise FloatingPointError(
                                "Non-finite weight encountered."
                            )
                        new = self._constrain_feature_weight(feature, new)

                        if abs(new) < 1e-12:
                            weights.pop(feature, None)

                        else:
                            weights[feature] = new

                    # L2 decay for existing untouched features.

                    for feature in list(weights):

                        if feature not in touched:

                            decay = 1.0 - (
                                self.learning_rate
                                * self._feature_regularization_strength(feature)
                            )
                            new = weights[feature] * decay

                            if abs(new) < 1e-12:
                                del weights[feature]

                            else:
                                weights[feature] = new

            # End of epoch evaluation.

            train_loss = self._loss_cached(
                parsed_train
            )

            val_loss = (
                self._loss_cached(parsed_val)
                if parsed_val
                else train_loss
            )

            history.append({
                "epoch": epoch,
                "training_loss": train_loss,
                "validation_loss": val_loss
            })

            print(
                f"Epoch {epoch:02d}/{self.epochs} | "
                f"Train loss: {train_loss:.5f} | "
                f"Validation loss: {val_loss:.5f}"
            )

            if val_loss < best_loss - 1e-6:

                best_loss = val_loss

                best_weights = {
                    label: dict(self.weights[label])
                    for label in LABELS
                }

                best_bias = dict(self.bias)

                stale_epochs = 0

            else:
                stale_epochs += 1

            if parsed_val and stale_epochs >= patience:

                print("Early stopping.")
                break

        if best_weights is not None:

            self.weights = best_weights
            self.bias = best_bias

        self.is_trained = True

        self.last_metrics = {

            "training_examples": len(parsed_train),

            "validation_examples": len(parsed_val),

            "epochs_completed": len(history),

            "best_validation_loss": best_loss,

            "history": history,

            "learned_features": self.feature_count(),

            "contextual_lexicon_vocabulary": (
                self.lexicon.vocabulary_size
            )
        }

        # Calibration uses a distinct calibration dataset
        # when supplied; otherwise it uses validation data.

        calibration_source = (
            calibration_examples
            or validation_examples
        )

        if calibrate and calibration_source:

            parsed_calibration = self._cache_examples(
                calibration_source,
                leave_one_out=False
            )

            calibration_result = self.calibrate(
                parsed_calibration
            )

            calibration_result["source"] = (
                "calibration_data"
                if calibration_examples
                else "validation_data"
            )
            calibration_result["validation_reused_for_model_selection"] = (
                not bool(calibration_examples)
            )
            if not calibration_examples and validation_examples:
                calibration_result["caveat"] = (
                    "Validation data also selected the training epoch; "
                    "a separate --calibration-data set gives a cleaner "
                    "calibration estimate."
                )

            self.last_metrics["calibration"] = (
                calibration_result
            )

        else:

            self.is_calibrated = False
            self.temperature = 1.0

            self.last_metrics["calibration"] = {
                "fitted": False,
                "reason": (
                    "Calibration disabled."
                    if not calibrate
                    else "No validation or calibration dataset supplied."
                )
            }

        print("\nTraining completed.")

        print(f"Training examples: {len(parsed_train)}")
        print(f"Validation examples: {len(parsed_val)}")
        print(f"Learned features: {self.feature_count()}")

        print(
            "Context lexicon vocabulary: "
            f"{self.lexicon.vocabulary_size}"
        )

        if self.is_calibrated:

            print(
                f"Validation-fitted temperature: "
                f"{self.temperature:.5f}"
            )

        return self.last_metrics
        # --------------------------------------------------------
    # TEMPERATURE CALIBRATION
    # --------------------------------------------------------

    def calibrate(self, parsed_validation):

        if not parsed_validation:

            self.temperature = 1.0
            self.is_calibrated = False

            return {
                "fitted": False,
                "reason": "No calibration examples."
            }

        calibration_counts = Counter(
            item["label"]
            for item in parsed_validation
        )

        # Avoid claiming reliable calibration from
        # a very small or class-imbalanced holdout.

        if (
            len(parsed_validation) < 30
            or any(
                calibration_counts[label] < 5
                for label in LABELS
            )
        ):

            self.temperature = 1.0
            self.is_calibrated = False

            return {
                "fitted": False,

                "reason": (
                    "Temperature fitting requires at least "
                    "30 holdout examples and at least 5 "
                    "examples per class."
                ),

                "examples": len(parsed_validation),

                "class_counts": dict(calibration_counts)
            }

        cached_scores = [
            (
                self.score(item["features"]),
                item["label"]
            )
            for item in parsed_validation
        ]

        def calibration_metrics(temperature):
            nll = 0.0
            brier = 0.0
            bins = [
                {"count": 0, "confidence": 0.0, "accuracy": 0.0}
                for _ in range(10)
            ]
            for scores, target in cached_scores:
                probabilities = softmax(scores, temperature)
                nll -= math.log(max(probabilities[target], 1e-15))
                brier += sum(
                    (probabilities[label] - float(label == target)) ** 2
                    for label in LABELS
                )
                predicted = max(
                    LABELS, key=lambda label: probabilities[label]
                )
                confidence = probabilities[predicted]
                bucket = bins[min(9, int(confidence * 10))]
                bucket["count"] += 1
                bucket["confidence"] += confidence
                bucket["accuracy"] += float(predicted == target)

            ece = 0.0
            for bucket in bins:
                if bucket["count"]:
                    count = bucket["count"]
                    ece += (count / len(cached_scores)) * abs(
                        bucket["confidence"] / count
                        - bucket["accuracy"] / count
                    )
            return {
                "negative_log_likelihood": nll / len(cached_scores),
                "multiclass_brier_score": brier / len(cached_scores),
                "expected_calibration_error_10_bins": ece
            }

        def objective(log_temperature):
            return calibration_metrics(math.exp(log_temperature))[
                "negative_log_likelihood"
            ]

        # Golden-section search over log temperature.

        left = -1.6
        right = 1.6

        ratio = (
            math.sqrt(5.0) - 1.0
        ) / 2.0

        x1 = right - ratio * (right - left)

        x2 = left + ratio * (right - left)

        f1 = objective(x1)
        f2 = objective(x2)

        for _ in range(80):

            if f1 > f2:

                left, x1, f1 = x1, x2, f2

                x2 = left + ratio * (right - left)

                f2 = objective(x2)

            else:

                right, x2, f2 = x2, x1, f1

                x1 = right - ratio * (right - left)

                f1 = objective(x1)

        best_log_t = (left + right) / 2.0

        fitted_temperature = math.exp(best_log_t)

        before_metrics = calibration_metrics(1.0)
        fitted_metrics = calibration_metrics(fitted_temperature)
        raw_nll = before_metrics["negative_log_likelihood"]
        fitted_nll = fitted_metrics["negative_log_likelihood"]

        boundary_solution = abs(best_log_t) >= 1.59

        improved = (
            fitted_nll < raw_nll - 1e-10
            and not boundary_solution
        )

        self.temperature = (
            fitted_temperature
            if improved else 1.0
        )

        self.is_calibrated = improved

        if improved:
            reason = None

        elif boundary_solution:
            reason = (
                "Temperature optimum reached the search "
                "boundary; fit was rejected."
            )

        else:
            reason = (
                "Temperature scaling did not improve "
                "held-out negative log-likelihood."
            )

        return {
            "fitted": improved,

            "temperature": self.temperature,

            "validation_nll_before": raw_nll,

            "validation_nll_after": (
                fitted_nll if improved else raw_nll
            ),

            "probability_metrics_before": before_metrics,

            "probability_metrics_after": (
                fitted_metrics if improved else before_metrics
            ),

            "nll_improved": improved,

            "examples": len(parsed_validation),

            "reason": reason
        }

    # --------------------------------------------------------
    # MODEL INFORMATION
    # --------------------------------------------------------

    def feature_count(self):

        return len({
            feature
            for label in LABELS
            for feature in self.weights[label]
        })

    # --------------------------------------------------------
    # EVALUATION
    # --------------------------------------------------------

    def evaluate(self, examples):

        return calculate_metrics(
            examples,
            self.predict
        )

    # --------------------------------------------------------
    # ONLINE FEEDBACK
    # --------------------------------------------------------

    def learn_from_label(
        self,
        text,
        label,
        learning_rate=None,
        feedback_path=None
    ):

        label = normalize_label(label)

        rate = (
            self.learning_rate
            if learning_rate is None
            else float(learning_rate)
        )

        if not math.isfinite(rate) or rate <= 0:

            raise ValueError(
                "Feedback learning rate must be finite and positive."
            )

        features, _, _ = self._extract_features(text)

        old_probabilities = softmax(
            self.score(features)
        )

        target_path = feedback_path or self.feedback_path

        # Record feedback before mutating model weights.

        append_feedback(
            text,
            label,
            target_path
        )

        for current_label in LABELS:

            error = old_probabilities[current_label] - (
                1.0 if current_label == label else 0.0
            )

            self.bias[current_label] -= rate * error

            weights = self.weights[current_label]

            for feature, value in features.items():

                old = weights.get(feature, 0.0)

                new = old - rate * (
                    error * value
                    + self._feature_regularization_strength(feature) * old
                )

                if not math.isfinite(new):

                    raise FloatingPointError(
                        "Non-finite feedback update."
                    )

                new = self._constrain_feature_weight(feature, new)

                if abs(new) < 1e-12:

                    weights.pop(feature, None)

                else:

                    weights[feature] = new

        self.feedback_count += 1

        # The model has changed; previous calibration is stale.

        self.temperature = 1.0
        self.is_calibrated = False

        return {

            "old_probabilities": old_probabilities,

            "new_probabilities": self.predict_proba(
                text,
                calibrated=False
            ),

            "feedback_count": self.feedback_count,

            "feedback_path": str(target_path)
        }

    # --------------------------------------------------------
    # MODEL PERSISTENCE
    # --------------------------------------------------------

    def save(self, path=DEFAULT_MODEL, backup=True):

        path = Path(path)

        data = {

            "version": VERSION,

            "name": ENGINE_NAME,

            "created_at": timestamp(),

            "labels": list(LABELS),

            "learning_rate": self.learning_rate,

            "regularization": self.regularization,

            "batch_size": self.batch_size,

            "epochs": self.epochs,

            "seed": self.seed,

            "feedback_path": self.feedback_path,

            "extractor": self.extractor.to_dict(),

            "context_lexicon": self.lexicon.to_dict(),

            "weights": self.weights,

            "bias": self.bias,

            "feedback_count": self.feedback_count,

            "is_trained": self.is_trained,

            "last_metrics": self.last_metrics,

            "temperature": self.temperature,

            "is_calibrated": self.is_calibrated
        }

        if backup and path.exists():

            shutil.copy2(
                path,
                path.with_suffix(
                    path.suffix + ".bak"
                )
            )

        write_json(path, data)

        print(f"Model saved: {path}")

    @classmethod
    def load(cls, path=DEFAULT_MODEL):

        path = Path(path)

        if not path.exists():

            raise FileNotFoundError(
                f"Model not found: {path}"
            )

        with path.open(
            "r",
            encoding="utf-8"
        ) as handle:

            data = json.load(handle)

        saved_version = data.get("version")
        if saved_version not in {51, 52, VERSION}:

            raise ValueError(
                f"Incompatible model version: {saved_version!r}. "
                "This loader supports Rama AI V5.1, V5.2, and V5.3."
            )

        if tuple(data.get("labels", ())) != LABELS:

            raise ValueError(
                "Model class definitions do not match Rama AI."
            )

        model = cls(

            learning_rate=float(
                data.get("learning_rate", 0.08)
            ),

            regularization=float(
                data.get("regularization", 0.0005)
            ),

            batch_size=int(
                data.get("batch_size", 16)
            ),

            epochs=int(
                data.get("epochs", 40)
            ),

            seed=int(
                data.get("seed", 52)
            ),

            feedback_path=data.get(
                "feedback_path",
                DEFAULT_FEEDBACK
            )
        )

        model.extractor = FeatureExtractor.from_dict(
            data.get("extractor")
        )

        model.lexicon = WeakPolarityLexicon.from_dict(
            data.get("context_lexicon")
        )

        model.weights = {}

        for label in LABELS:

            source = data.get(
                "weights", {}
            ).get(label, {})

            model.weights[label] = {}

            for feature, weight in source.items():

                weight = float(weight)

                if not math.isfinite(weight):

                    raise ValueError(
                        f"Non-finite weight in model: {feature}"
                    )

                model.weights[label][feature] = (
                    model._constrain_feature_weight(feature, weight)
                )

        model.bias = {

            label: float(
                data.get("bias", {}).get(label, 0.0)
            )

            for label in LABELS
        }

        if not all(
            math.isfinite(value)
            for value in model.bias.values()
        ):

            raise ValueError(
                "Model contains non-finite bias values."
            )

        model.feedback_count = int(
            data.get("feedback_count", 0)
        )

        model.is_trained = bool(
            data.get("is_trained", False)
        )

        model.last_metrics = data.get(
            "last_metrics", {}
        )

        model.temperature = float(
            data.get("temperature", 1.0)
        )

        model.is_calibrated = bool(
            data.get("is_calibrated", False)
        )

        if (
            not math.isfinite(model.temperature)
            or model.temperature <= 0
        ):

            model.temperature = 1.0
            model.is_calibrated = False

        # The new contextual cues and their scales differ from older
        # extractors. Keep the old model usable, but do not present its
        # temperature as valid after the feature semantics have changed.
        if saved_version < VERSION:
            model.temperature = 1.0
            model.is_calibrated = False
            model.last_metrics = dict(model.last_metrics or {})
            model.last_metrics["calibration_invalidated_on_load"] = (
                "Feature extraction changed in V5.3; recalibrate with a "
                "separate labeled calibration set."
            )

        return model


# ============================================================
# V4.5 COMPATIBILITY ADAPTER
# ============================================================

class LegacyV45Adapter:
    """
    Loads V4.5 models for prediction, explanation
    and comparative evaluation.

    It does not retrain or modify V4.5 models.
    """

    def __init__(self, data):

        self.weights = {

            label: {
                key: float(value)
                for key, value in
                data.get("weights", {}).get(label, {}).items()
            }

            for label in LABELS
        }

        self.bias = {

            label: float(
                data.get("bias", {}).get(label, 0.0)
            )

            for label in LABELS
        }

        self.temperature = float(
            data.get("temperature", 1.0)
        )

        self.is_calibrated = bool(
            data.get("is_calibrated", False)
        )

        extractor_data = data.get(
            "extractor", {}
        )

        self.max_ngram = int(
            extractor_data.get("max_ngram", 3)
        )

        self.negation_window = int(
            extractor_data.get("negation_window", 3)
        )

        self.version = 45

    @classmethod
    def load(cls, path):

        with Path(path).open(
            "r",
            encoding="utf-8"
        ) as handle:

            data = json.load(handle)

        if (
            data.get("version") != 45
            or tuple(data.get("labels", ())) != LABELS
        ):

            raise ValueError(
                "Not a compatible Rama AI V4.5 model."
            )

        return cls(data)

    def extract(self, text):

        text = str(text).lower()

        text = (
            text.replace("’", "'")
            .replace("‘", "'")
            .replace("\uFFFD", " ")
        )

        features = {}

        for sentence in SENTENCE_RE.split(text):

            tokens = TOKEN_RE.findall(sentence)

            if not tokens:
                continue

            for token in tokens:

                if token not in LEGACY_STOPWORDS:

                    features[f"U:{token}"] = 1.0

            for n in range(2, self.max_ngram + 1):

                for i in range(len(tokens) - n + 1):

                    phrase = " ".join(
                        tokens[i:i+n]
                    )

                    features[f"NGRAM{n}:{phrase}"] = 1.0

            # Original V4.5 negation.

            for i, token in enumerate(tokens):

                if token in LEGACY_NEGATORS:

                    collected = 0

                    for following in tokens[i + 1:]:

                        if (
                            following in LEGACY_CONTRAST_WORDS
                            or following in LEGACY_NEGATORS
                        ):
                            break

                        if following in LEGACY_NEGATION_FILLERS:
                            continue

                        if following not in LEGACY_STOPWORDS:

                            features[
                                f"NEG:{following}"
                            ] = 1.0

                            collected += 1

                        if collected >= self.negation_window:
                            break

            # Original V4.5 contrast.

            for i, token in enumerate(tokens):

                if token in LEGACY_CONTRAST_WORDS:

                    features[
                        f"CONTRAST:{token}"
                    ] = 1.0

                    collected = 0

                    for following in tokens[i + 1:]:

                        if following in LEGACY_CONTRAST_WORDS:
                            break

                        if following not in LEGACY_STOPWORDS:

                            features[
                                f"AFTER_CONTRAST:{following}"
                            ] = 1.0

                            collected += 1

                        if collected >= self.negation_window:
                            break

        return features

    def score(self, features):

        return {

            label: (
                self.bias[label]
                + sum(
                    self.weights[label].get(feature, 0.0)
                    * value
                    for feature, value in features.items()
                )
            )

            for label in LABELS
        }

    def predict_proba(self, text):

        temperature = (
            self.temperature
            if self.is_calibrated
            else 1.0
        )

        return softmax(
            self.score(self.extract(text)),
            temperature
        )

    def predict(self, text):

        probabilities = self.predict_proba(text)

        label = max(
            probabilities,
            key=probabilities.get
        )

        return {

            "label": label,

            "probabilities": probabilities,

            "confidence": probabilities[label],

            "confidence_is_calibrated": self.is_calibrated
        }

    def evaluate(self, examples):

        return calculate_metrics(
            examples,
            self.predict
        )

    def explain(self, text, limit=30):

        features = self.extract(text)

        scores = self.score(features)

        probabilities = softmax(
            scores,
            self.temperature if self.is_calibrated else 1.0
        )

        contributions = {}

        for label in LABELS:

            items = []

            for feature, value in features.items():

                weight = self.weights[label].get(
                    feature, 0.0
                )

                items.append({

                    "feature": feature,

                    "value": value,

                    "weight": weight,

                    "contribution": weight * value,

                    "known": feature in self.weights[label]
                })

            contributions[label] = sorted(
                items,
                key=lambda item: abs(item["contribution"]),
                reverse=True
            )[:limit]

        known = sum(

            any(
                feature in self.weights[label]
                for label in LABELS
            )

            for feature in features
        )

        return {

            "prediction": max(
                probabilities,
                key=probabilities.get
            ),

            "probabilities": probabilities,

            "scores": scores,

            "features_extracted": len(features),

            "features_known": known,

            "contributions": contributions,

            "calibration": (
                "validation-fitted"
                if self.is_calibrated
                else "uncalibrated"
            )
        }


def load_any_model(path):
    """Load V4.5 or V5.x for evaluation and comparison."""

    with Path(path).open(
        "r",
        encoding="utf-8"
    ) as handle:

        data = json.load(handle)

    version = data.get("version")

    if version in {51, 52, VERSION}:
        return RamaAI.load(path)

    if version == 45:
        return LegacyV45Adapter.load(path)

    raise ValueError(
        f"Unsupported model version: {version!r}"
    )
# ============================================================
# FEEDBACK STORAGE
# ============================================================

def append_feedback(
    text,
    label,
    path=DEFAULT_FEEDBACK
):

    path = Path(path)

    path.parent.mkdir(
        parents=True,
        exist_ok=True
    )

    with path.open(
        "a",
        encoding="utf-8",
        newline=""
    ) as handle:

        csv.writer(
            handle,
            delimiter="\t"
        ).writerow([
            normalize_label(label),
            text
        ])


# ============================================================
# EVALUATION REPORTING
# ============================================================

def print_metrics(metrics, title="EVALUATION"):

    print("\n" + "=" * 60)
    print(title)
    print("=" * 60)

    print(
        f"Examples:  {metrics['examples']}"
    )

    print(
        f"Accuracy:  {metrics['accuracy']:.4f}"
    )

    print(
        f"Macro F1:  {metrics['macro_f1']:.4f}"
    )

    probability_metrics = metrics.get("probability_metrics")
    if probability_metrics:
        print(
            "Log loss:  "
            f"{probability_metrics['negative_log_likelihood']:.4f}"
        )
        print(
            "Brier:     "
            f"{probability_metrics['multiclass_brier_score']:.4f}"
        )
        print(
            "ECE (10):  "
            f"{probability_metrics['expected_calibration_error_10_bins']:.4f}"
        )

    print("\nPer-class metrics")

    for label in LABELS:

        item = metrics["classes"][label]

        print(
            f"{label:10s} "
            f"P={item['precision']:.4f} "
            f"R={item['recall']:.4f} "
            f"F1={item['f1']:.4f} "
            f"N={item['support']}"
        )

    print("\nConfusion matrix")

    print(
        f"{'Actual / Pred':15s}"
        + "".join(
            f"{label:12s}"
            for label in LABELS
        )
    )

    for actual in LABELS:

        print(
            f"{actual:15s}"
            + "".join(
                f"{metrics['confusion_matrix'][actual][pred]:12d}"
                for pred in LABELS
            )
        )


def evaluate_file(model, path):

    examples, _ = read_tsv(
        path,
        strict=True
    )

    if not examples:
        raise ValueError(
            f"No valid examples in {path}"
        )

    return {
        "file": str(path),
        "metrics": model.evaluate(examples)
    }


def batch_test(model, directory):

    directory = Path(directory)

    if not directory.is_dir():
        raise NotADirectoryError(directory)

    files = sorted(
        directory.glob("*.tsv")
    )

    if not files:
        raise ValueError(
            f"No TSV files found in {directory}"
        )

    results = []
    all_examples = []

    for path in files:

        examples, _ = read_tsv(
            path,
            strict=True
        )

        if not examples:
            raise ValueError(
                f"Empty test dataset: {path}"
            )

        metrics = model.evaluate(examples)

        print_metrics(
            metrics,
            str(path)
        )

        results.append({
            "file": str(path),
            "metrics": metrics
        })

        all_examples.extend(examples)

    combined = model.evaluate(all_examples)

    print_metrics(
        combined,
        "COMBINED BATCH TEST"
    )

    return {
        "created_at": timestamp(),
        "datasets": results,
        "combined": combined
    }


# ============================================================
# MODEL COMPARISON
# ============================================================

def compare_models(model_paths, test_directory):

    directory = Path(test_directory)

    files = sorted(
        directory.glob("*.tsv")
    )

    if not files:
        raise ValueError(
            "No test TSV files found."
        )

    datasets = {}

    for path in files:

        examples, _ = read_tsv(
            path,
            strict=True
        )

        if not examples:
            raise ValueError(
                f"Empty test dataset: {path}"
            )

        datasets[str(path)] = examples

    comparison = {
        "created_at": timestamp(),
        "models": {}
    }

    print("\nMODEL COMPARISON")
    print("=" * 75)

    for model_path in model_paths:

        model = load_any_model(model_path)

        results = {
            name: model.evaluate(examples)
            for name, examples in datasets.items()
        }

        combined_examples = [
            item
            for examples in datasets.values()
            for item in examples
        ]

        results["combined"] = model.evaluate(
            combined_examples
        )

        comparison["models"][str(model_path)] = results

        metrics = results["combined"]

        print(
            f"{model_path:40s} "
            f"Accuracy={metrics['accuracy']:.4f} "
            f"Macro-F1={metrics['macro_f1']:.4f}"
        )

    return comparison


# ============================================================
# ERROR ANALYSIS
# ============================================================

def error_analysis(
    model,
    dataset_path,
    output_path
):

    examples, _ = read_tsv(
        dataset_path,
        strict=True
    )

    if not examples:
        raise ValueError(
            "Error-analysis dataset is empty."
        )

    output_path = Path(output_path)

    output_path.parent.mkdir(
        parents=True,
        exist_ok=True
    )

    mistakes = Counter()
    rows = []
    correct = 0

    for item in examples:

        actual = item["label"]

        probabilities = model.predict_proba(
            item["text"]
        )

        predicted = max(
            probabilities,
            key=probabilities.get
        )

        if predicted == actual:
            correct += 1
            continue

        mistakes[
            f"{actual} -> {predicted}"
        ] += 1

        rows.append({

            "actual": actual,

            "predicted": predicted,

            "confidence": probabilities[predicted],

            "positive_probability": probabilities["positive"],

            "neutral_probability": probabilities["neutral"],

            "negative_probability": probabilities["negative"],

            "text": item["text"]
        })

    columns = [
        "actual",
        "predicted",
        "confidence",
        "positive_probability",
        "neutral_probability",
        "negative_probability",
        "text"
    ]

    with output_path.open(
        "w",
        encoding="utf-8",
        newline=""
    ) as handle:

        writer = csv.DictWriter(
            handle,
            fieldnames=columns,
            delimiter="\t",
            quoting=csv.QUOTE_MINIMAL
        )

        writer.writeheader()
        writer.writerows(rows)

    total = len(examples)
    incorrect = len(rows)

    report = {

        "created_at": timestamp(),

        "dataset": str(dataset_path),

        "output": str(output_path),

        "examples": total,

        "correct": correct,

        "incorrect": incorrect,

        "accuracy": correct / total,

        "error_rate": incorrect / total,

        "error_categories": dict(mistakes)
    }

    print_metrics(
        model.evaluate(examples),
        "ERROR ANALYSIS — SUMMARY"
    )

    print(
        f"\nIncorrect predictions: {incorrect}"
    )

    print(
        f"Output saved: {output_path}"
    )

    return report


# ============================================================
# GUI
# ============================================================

def run_gui(model, model_path):
    try:
        from PySide6.QtWidgets import (
            QApplication,
            QHBoxLayout,
            QLabel,
            QMessageBox,
            QPlainTextEdit,
            QPushButton,
            QVBoxLayout,
            QWidget,
        )
        from rama_ui.shell import RamaShellWindow
    except ImportError as exc:
        raise RuntimeError("The sentiment GUI requires PySide6.") from exc

    if not isinstance(model, RamaAI):
        raise RuntimeError(
            "The V5.3 GUI with online feedback "
            "requires a Rama AI V5.x model."
        )

    class SentimentWindow(RamaShellWindow):
        def __init__(self):
            super().__init__(
                window_title=ENGINE_NAME.upper(),
                subtitle="CONTEXTUAL THREE-CLASS SENTIMENT ANALYSIS",
                project_name=Path(model_path).name,
                navigation=(("analyze", "Analyze", "01"),),
                size=(1120, 820),
                minimum_size=(850, 620),
            )
            self.navigationRequested.connect(self.set_active_page)
            self.set_active_page("analyze")
            eyebrow = QLabel("RAMA AI / SENTIMENT")
            eyebrow.setObjectName("pageEyebrow")
            title = QLabel(ENGINE_NAME)
            title.setObjectName("pageTitle")
            self.main_layout.addWidget(eyebrow)
            self.main_layout.addWidget(title)
            self.main_layout.addWidget(QLabel("Enter text to inspect its prediction, confidence, and contextual cues."))
            self.text_input = QPlainTextEdit()
            self.text_input.setPlaceholderText("Enter text to analyze…")
            self.text_input.setMinimumHeight(130)
            self.main_layout.addWidget(self.text_input)
            actions = QHBoxLayout()
            analyze = QPushButton("Analyze")
            analyze.setObjectName("primaryButton")
            analyze.clicked.connect(self.predict_action)
            actions.addWidget(analyze)
            for label in LABELS:
                button = QPushButton(f"Feedback: {label.title()}")
                button.clicked.connect(lambda _checked=False, selected=label: self.feedback_action(selected))
                actions.addWidget(button)
            self.main_layout.addLayout(actions)
            self.output = QPlainTextEdit()
            self.output.setReadOnly(True)
            self.main_layout.addWidget(self.output, 1)

        def predict_action(self):
            text = self.text_input.toPlainText().strip()
            if not text:
                self.output.setPlainText("Enter some text first.")
                return
            try:
                result = model.explain(text)
            except Exception as exc:
                QMessageBox.critical(self, "Analysis failed", str(exc))
                return
            lines = [
                f"Prediction: {result['prediction'].upper()}",
                "",
                "Class probabilities:",
                *(f"{label.title():10s}: {result['probabilities'][label] * 100:.2f}%" for label in LABELS),
                "",
                f"Calibration: {result['calibration']}",
                f"Temperature: {model.temperature:.5f}",
                f"Distinct active features: {result['features_extracted']}",
                f"Known active features: {result['features_known']}",
                f"Contextual features: {result['contextual_features']}",
                f"Clauses analysed: {result['clauses_analyzed']}",
                f"Decision margin: {result['decision_margin'] * 100:.2f} points over {result['runner_up']}",
                "",
                "Top feature contributions:",
            ]
            for label in LABELS:
                lines.append(f"\n{label.upper()}")
                lines.extend(
                    f"{feature['feature']}: {feature['contribution']:+.4f}"
                    for feature in result["contributions"][label][:10]
                )
            lines.append("\nContext clause cues:")
            for index, item in enumerate(result["context_diagnostics"], start=1):
                clause_probabilities = item.get("probabilities") or {}
                probability_text = (
                    " | ".join(f"{label[:3]} {clause_probabilities[label] * 100:.0f}%" for label in LABELS)
                    if clause_probabilities else "no learned cue"
                )
                cue_text = ", cues=" + ",".join(item["neutral_cues"]) if item.get("neutral_cues") else ""
                lines.append(
                    f"Clause {index} [{item.get('contrast_role', 'plain')}]: "
                    f"{item['tone'] or 'undetermined'} ({item['marker'] or 'no contrast marker'}; "
                    f"{probability_text}{cue_text}) — {item.get('text', '')}"
                )
            self.output.setPlainText("\n".join(lines))

        def feedback_action(self, label):
            text = self.text_input.toPlainText().strip()
            if not text:
                self.output.setPlainText("Enter text before submitting feedback.")
                return
            try:
                result = model.learn_from_label(text, label)
                model.save(model_path)
            except Exception as exc:
                QMessageBox.critical(self, "Could not save feedback", str(exc))
                return
            self.output.setPlainText(
                f"Feedback recorded: {label.upper()}\n\n"
                f"Old probability: {result['old_probabilities'][label] * 100:.2f}%\n"
                f"New probability: {result['new_probabilities'][label] * 100:.2f}%\n"
                f"Feedback updates: {model.feedback_count}\n\nCalibration invalidated."
            )

    app = QApplication.instance()
    owns_application = app is None
    if owns_application:
        app = QApplication(sys.argv)
    window = SentimentWindow()
    window.show()
    if owns_application:
        app.exec()


# ============================================================
# COMMAND LINE
# ============================================================

def main():

    parser = argparse.ArgumentParser(
        description=(
            f"{ENGINE_NAME} — contextual sentiment analysis"
        )
    )

    operations = parser.add_mutually_exclusive_group()

    operations.add_argument(
        "--validate",
        nargs="+",
        metavar="TSV"
    )

    operations.add_argument(
        "--split",
        metavar="TSV"
    )

    operations.add_argument(
        "--train",
        action="store_true"
    )

    operations.add_argument(
        "--validate-model",
        metavar="TSV"
    )

    operations.add_argument(
        "--test",
        metavar="TSV"
    )

    operations.add_argument(
        "--batch-test",
        metavar="DIRECTORY"
    )

    operations.add_argument(
        "--compare",
        nargs="+",
        metavar="MODEL"
    )

    operations.add_argument(
        "--error-analysis",
        metavar="TSV"
    )

    operations.add_argument(
        "--explain",
        action="store_true"
    )

    operations.add_argument(
        "--gui",
        action="store_true"
    )

    parser.add_argument(
        "--data",
        default=DEFAULT_DATA
    )

    parser.add_argument(
        "--validation-data"
    )

    parser.add_argument(
        "--calibration-data"
    )

    parser.add_argument(
        "--model",
        default=DEFAULT_MODEL
    )

    parser.add_argument(
        "--test-dir"
    )

    parser.add_argument(
        "--report"
    )

    parser.add_argument(
        "--text"
    )

    parser.add_argument(
        "--output"
    )

    parser.add_argument(
        "--output-dir",
        default="datasets/v5_1_split"
    )

    parser.add_argument(
        "--validation-ratio",
        type=float,
        default=0.15
    )

    parser.add_argument(
        "--test-ratio",
        type=float,
        default=0.15
    )

    parser.add_argument(
        "--epochs",
        type=int,
        default=30
    )

    parser.add_argument(
        "--learning-rate",
        type=float,
        default=0.08
    )

    parser.add_argument(
        "--regularization",
        type=float,
        default=0.0005
    )

    parser.add_argument(
        "--batch-size",
        type=int,
        default=16
    )

    parser.add_argument(
        "--seed",
        type=int,
        default=42
    )

    parser.add_argument(
        "--feedback-file",
        default=DEFAULT_FEEDBACK
    )

    parser.add_argument(
        "--include-feedback",
        action="store_true"
    )

    parser.add_argument(
        "--continue-training",
        action="store_true"
    )

    parser.add_argument(
        "--no-calibration",
        action="store_true"
    )

    args = parser.parse_args()

    # --------------------------------------------------------
    # VALIDATE
    # --------------------------------------------------------

    if args.validate:

        save_report(
            args.report,
            validate_files(args.validate)
        )

        return

    # --------------------------------------------------------
    # SPLIT
    # --------------------------------------------------------

    if args.split:

        split_dataset(
            args.split,
            args.output_dir,
            args.validation_ratio,
            args.test_ratio,
            args.seed
        )

        return

    # --------------------------------------------------------
    # TRAIN
    # --------------------------------------------------------

    if args.train:

        train_examples, _ = read_tsv(
            args.data,
            strict=True
        )

        if (
            args.include_feedback
            and Path(args.feedback_file).exists()
        ):

            feedback, _ = read_tsv(
                args.feedback_file,
                strict=True
            )

            train_examples.extend(feedback)

            print(
                f"Feedback examples added: {len(feedback)}"
            )

        validation_examples = []
        calibration_examples = []

        if args.validation_data:

            validation_examples, _ = read_tsv(
                args.validation_data,
                strict=True
            )

        if args.calibration_data:

            calibration_examples, _ = read_tsv(
                args.calibration_data,
                strict=True
            )

        if args.continue_training:

            model = RamaAI.load(args.model)

            model.learning_rate = args.learning_rate
            model.regularization = args.regularization
            model.batch_size = args.batch_size
            model.epochs = args.epochs
            model.seed = args.seed
            model.feedback_path = args.feedback_file

        else:

            model = RamaAI(
                learning_rate=args.learning_rate,
                regularization=args.regularization,
                batch_size=args.batch_size,
                epochs=args.epochs,
                seed=args.seed,
                feedback_path=args.feedback_file
            )

        print(
            f"Training examples: {len(train_examples)}"
        )

        print(
            f"Validation examples: {len(validation_examples)}"
        )

        print(
            "Calibration examples: "
            f"{len(calibration_examples) if calibration_examples else len(validation_examples)}"
        )

        model.fit(
            train_examples,
            validation_examples,
            continue_training=args.continue_training,
            calibrate=not args.no_calibration,
            calibration_examples=calibration_examples
        )

        model.save(args.model)

        save_report(
            args.report,
            model.last_metrics
        )

        return

    # --------------------------------------------------------
    # MODEL COMPARISON
    # --------------------------------------------------------

    if args.compare:

        if not args.test_dir:

            parser.error(
                "--compare requires --test-dir."
            )

        save_report(
            args.report,
            compare_models(
                args.compare,
                args.test_dir
            )
        )

        return

    # --------------------------------------------------------
    # ERROR ANALYSIS
    # --------------------------------------------------------

    if args.error_analysis:

        model = load_any_model(args.model)

        output_path = (
            args.output
            or "reports/error_analysis.tsv"
        )

        report = error_analysis(
            model,
            args.error_analysis,
            output_path
        )

        save_report(
            args.report,
            report
        )

        return

    # --------------------------------------------------------
    # EVALUATION
    # --------------------------------------------------------

    if (
        args.validate_model
        or args.test
        or args.batch_test
    ):

        model = load_any_model(args.model)

        if args.validate_model:

            result = evaluate_file(
                model,
                args.validate_model
            )

            print_metrics(
                result["metrics"],
                "VALIDATION"
            )

            save_report(
                args.report,
                result
            )

            return

        if args.test:

            result = evaluate_file(
                model,
                args.test
            )

            print_metrics(
                result["metrics"],
                "TEST"
            )

            save_report(
                args.report,
                result
            )

            return

        if args.batch_test:

            save_report(
                args.report,
                batch_test(model, args.batch_test)
            )

            return

    # --------------------------------------------------------
    # GUI
    # --------------------------------------------------------

    if args.gui:

        model = RamaAI.load(args.model)

        run_gui(
            model,
            args.model
        )

        return

    # --------------------------------------------------------
    # PREDICTION AND EXPLANATION
    # --------------------------------------------------------

    if args.text:

        model = load_any_model(args.model)

        result = (
            model.explain(args.text)
            if args.explain
            else model.predict(args.text)
        )

        prediction_label = (
            result["prediction"]
            if "prediction" in result
            else result["label"]
        )

        print(
            f"\nPrediction: {prediction_label.upper()}"
        )

        probabilities = result["probabilities"]

        print("\nClass probabilities:")

        for label in LABELS:

            print(
                f"{label.title():10s}: "
                f"{probabilities[label] * 100:.2f}%"
            )

        is_calibrated = result.get(
            "confidence_is_calibrated",
            False
        )

        if isinstance(model, RamaAI):

            print(
                "\nCalibration: "
                + (
                    "validation-fitted"
                    if model.is_calibrated
                    else "uncalibrated"
                )
            )

            print(
                f"Temperature: {model.temperature:.5f}"
            )

        else:

            print(
                "\nCalibration: "
                + (
                    "validation-fitted"
                    if is_calibrated
                    else "uncalibrated"
                )
            )

            print(
                f"Temperature: {model.temperature:.5f}"
            )

        if args.explain:

            print(
                f"Distinct active features: "
                f"{result['features_extracted']}"
            )

            print(
                f"Known active features: "
                f"{result['features_known']} "
                f"({result.get('feature_coverage', 0.0) * 100:.1f}% coverage)"
            )

            if "contextual_features" in result:

                print(
                    f"Contextual features: "
                    f"{result['contextual_features']}"
                )

                print(
                    f"Clauses analysed: "
                    f"{result['clauses_analyzed']}"
                )

                print(
                    f"Decision margin over {result['runner_up']}: "
                    f"{result['decision_margin'] * 100:.2f} percentage points"
                )

            print("\nTop feature contributions:")

            for label in LABELS:

                print(f"\n{label.upper()}")

                for item in result["contributions"][label]:

                    print(
                        f"{item['feature']:<48} "
                        f"{item['contribution']:+.5f}"
                    )

            if "margin_contributions" in result:
                print("\nLargest predicted-vs-runner-up contributions:")
                for item in result["margin_contributions"][:10]:
                    print(
                        f"{item['feature']:<48} "
                        f"{item['contribution']:+.5f}"
                    )

            if "context_diagnostics" in result:
                print("\nClause analysis:")
                for index, item in enumerate(
                    result["context_diagnostics"], start=1
                ):
                    probabilities = item.get("probabilities") or {}
                    distribution = (
                        ", ".join(
                            f"{label}={probabilities[label] * 100:.1f}%"
                            for label in LABELS
                        )
                        if probabilities else "no learned cue"
                    )
                    print(
                        f"{index}. {item.get('tone') or 'undetermined'} "
                        f"[{item.get('contrast_role', 'plain')}; "
                        f"{item.get('marker') or 'no marker'}] "
                        f"{distribution}: {item.get('text', '')}"
                    )

        else:

            print(
                f"\nConfidence: "
                f"{result['confidence'] * 100:.2f}%"
            )

        return

    parser.print_help()


# ============================================================
# ENTRY POINT
# ============================================================

if __name__ == "__main__":

    try:

        main()

    except (
        ValueError,
        FileNotFoundError,
        NotADirectoryError,
        RuntimeError,
        FloatingPointError
    ) as exc:

        print(
            f"\nERROR: {exc}",
            file=sys.stderr
        )

        sys.exit(1)
