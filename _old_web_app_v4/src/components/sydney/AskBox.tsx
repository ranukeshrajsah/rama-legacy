import React, { useState } from "react";
import { useAskProject } from "../../hooks/useSydneyQueries";
import SourcesPanel from "./SourcesPanel";
import ConflictNotice from "./ConflictNotice";
import CitationReport from "./CitationReport";

type Props = {
  projectId: string;
  documents: { document_id: string; filename: string }[];
};

export const AskBox: React.FC<Props> = ({ projectId, documents }) => {
  const [question, setQuestion] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [conversationContext, setConversationContext] = useState("");

  const ask = useAskProject(projectId);
  const answer = ask.data;

  function toggleDocument(documentId: string) {
    setSelected((current) =>
      current.includes(documentId)
        ? current.filter((id) => id !== documentId)
        : [...current, documentId],
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question.trim()) return;

    await ask.mutateAsync({
      question: question.trim(),
      documentIds: selected,
      conversationContext: conversationContext.trim(),
    });
  }

  return (
    <section className="sydney-panel sydney-ask">
      <h3>Ask this project</h3>

      <form onSubmit={handleSubmit}>
        <label htmlFor="sydney-question">Question</label>
        <textarea
          id="sydney-question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          rows={3}
          required
        />

        {documents.length > 0 && (
          <fieldset>
            <legend>Limit to documents</legend>
            {documents.map((document) => (
              <label
                key={document.document_id}
                className="sydney-checkbox"
              >
                <input
                  type="checkbox"
                  checked={selected.includes(document.document_id)}
                  onChange={() => toggleDocument(document.document_id)}
                />
                {document.filename}
              </label>
            ))}
          </fieldset>
        )}

        <label htmlFor="sydney-context">Conversation context</label>
        <textarea
          id="sydney-context"
          value={conversationContext}
          onChange={(event) => setConversationContext(event.target.value)}
          rows={2}
          placeholder="Optional prior context"
        />

        <button type="submit" disabled={ask.isPending}>
          {ask.isPending ? "Thinking…" : "Ask"}
        </button>
      </form>

      <div aria-live="polite">
        {ask.isError && (
          <p className="sydney-status-danger">
            Could not answer this question. Please try again.
          </p>
        )}

        {answer && (
          <div className="sydney-answer">
            <h4>Answer</h4>
            <p>{answer.answer ?? answer.content}</p>

            {answer.uncertainty?.length ? (
              <div className="sydney-panel sydney-uncertainty">
                <strong>Uncertainty</strong>
                <ul>
                  {answer.uncertainty.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <CitationReport report={answer.citation_report} />
            <SourcesPanel sources={answer.sources} />
            <ConflictNotice conflicts={answer.conflicts} />
          </div>
        )}
      </div>
    </section>
  );
};

export default AskBox;
