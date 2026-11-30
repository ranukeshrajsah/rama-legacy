import React, { useEffect, useRef, useState } from "react";

type Props = {
  text: string;
  onDictation?: (text: string) => void;
};

const RATES = [0.75, 1, 1.25] as const;

export const SpeechControls: React.FC<Props> = ({ text, onDictation }) => {
  const [rate, setRate] = useState<number>(1);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState("");
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    return () => {
      window.speechSynthesis?.cancel();
      recognitionRef.current?.stop?.();
    };
  }, []);

  function speak() {
    if (!("speechSynthesis" in window)) {
      setMessage("Read-aloud is not available in this browser.");
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = rate;
    utterance.lang = navigator.language || "en-US";
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);

    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  function stopSpeaking() {
    window.speechSynthesis?.cancel();
    setSpeaking(false);
  }

  function startDictation() {
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setMessage(
        "Dictation is not available in this browser. Type your message instead.",
      );
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = navigator.language || "en-US";
      recognition.interimResults = false;
      recognition.continuous = false;

      recognition.onresult = (event: any) => {
        const transcript = Array.from(event.results)
          .map((result: any) => result[0].transcript)
          .join(" ")
          .trim();

        if (transcript && onDictation) {
          onDictation(transcript);
        }
      };

      recognition.onend = () => setListening(false);
      recognition.onerror = () => {
        setListening(false);
        setMessage("Dictation failed or permission was denied.");
      };

      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
      setMessage("Listening…");
    } catch {
      setMessage("Dictation could not start.");
    }
  }

  function stopDictation() {
    recognitionRef.current?.stop?.();
    setListening(false);
    setMessage("");
  }

  return (
    <div className="sydney-speech-controls">
      <button
        type="button"
        onClick={speak}
        disabled={speaking || !text.trim()}
        aria-label="Read answer aloud"
      >
        Read aloud
      </button>

      <button
        type="button"
        onClick={stopSpeaking}
        disabled={!speaking}
        aria-label="Stop reading aloud"
      >
        Stop
      </button>

      <label htmlFor="sydney-speech-rate">Speed</label>
      <select
        id="sydney-speech-rate"
        value={rate}
        onChange={(event) => setRate(Number(event.target.value))}
      >
        {RATES.map((value) => (
          <option key={value} value={value}>
            {value}×
          </option>
        ))}
      </select>

      <button
        type="button"
        onClick={listening ? stopDictation : startDictation}
        aria-label={listening ? "Stop dictation" : "Start dictation"}
      >
        {listening ? "Stop dictation" : "Dictate"}
      </button>

      <p aria-live="polite" className="sydney-muted">
        {message}
      </p>
    </div>
  );
};

export default SpeechControls;
