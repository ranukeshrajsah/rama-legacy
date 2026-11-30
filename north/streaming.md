# Smooth AI Streaming — Implementation Report

**Goal:** make AI response streaming and page flow smooth — steady text reveal, no jitter, no layout/scroll jumps, no markdown flicker mid-stream.

**App:** `v5_webapp` (React + TypeScript + Vite, Rama backend adapter, SSE token stream via `/api` proxy → `:8798`).

---

## 1. Stream pacing hook — `src/lib/useSmoothStream.ts`

New file. Buffers erratic network chunks into a steady ~60fps reveal using `requestAnimationFrame`. Reveals a fraction of the remaining text per frame (adaptive step), so bursts don't pop in all at once. When streaming ends it snaps to the full text.

```ts
import { useEffect, useRef, useState } from 'react'

/**
 * Paces an erratic text stream into a steady reveal.
 * While `isStreaming`, reveals a few characters per animation frame;
 * when the stream ends, jumps straight to the full text.
 */
export function useSmoothStream(streamedText: string, isStreaming: boolean): string {
  const [displayed, setDisplayed] = useState(streamedText)
  const indexRef = useRef(streamedText.length)

  useEffect(() => {
    if (!isStreaming) {
      indexRef.current = streamedText.length
      setDisplayed(streamedText)
      return
    }
    if (indexRef.current > streamedText.length) indexRef.current = 0 // regenerated stream
    let frame = 0
    const tick = () => {
      if (indexRef.current < streamedText.length) {
        const remaining = streamedText.length - indexRef.current
        indexRef.current = Math.min(streamedText.length, indexRef.current + Math.max(1, Math.ceil(remaining / 10)))
        setDisplayed(streamedText.slice(0, indexRef.current))
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [streamedText, isStreaming])

  return displayed
}
```

## 2. Message renderer — `src/components/chat/Message.tsx`

Streaming messages render paced plain text split into word/space tokens (each token fades in). Completed messages render the full `Markdown` component — so partial markdown (`**bold**`, lists, code fences) never flickers mid-stream.

```tsx
import { useMemo, useState } from 'react'
import type { ChatMessage, Artifact } from '../../types'
import { useApp } from '../../lib/store/AppStore'
import { useSmoothStream } from '../../lib/useSmoothStream'
import Markdown from './Markdown'

// inside component:
const content = versions.length > 1 ? versions[revision] : message.content
const streaming = message.status === 'streaming'
const paced = useSmoothStream(content, streaming)
const streamTokens = useMemo(() => paced.split(/(\s+)/), [paced])

// inside the bubble:
{editing ? ( /* edit UI */ )
 : user ? <div className="plain">{content}</div>
 : streaming
   ? <div className="stream-text">
       {streamTokens.map((token, i) => <span key={i} className="stream-token">{token}</span>)}
     </div>
   : <Markdown source={display} citations={showSources ? message.citations : []} />}
{message.status === 'streaming' && <span className="typing"><span/><span/><span/></span>}
```

## 3. CSS — `src/styles/global.css`

```css
/* Smooth streaming */
.stream-text { white-space: pre-wrap; word-break: break-word; overflow-anchor: auto; }
.stream-token { animation: streamTokenIn .3s cubic-bezier(.16,1,.3,1) both; }
@keyframes streamTokenIn { from { opacity: 0; } to { opacity: 1; } }
```

- `overflow-anchor: auto` keeps the scroll position stable while the bubble grows (no scroll jitter).
- Only newly mounted tokens animate — already-revealed text never re-fades.

## 4. Supporting stream plumbing — `src/lib/store/AppStore.tsx`

SSE tokens append to the streaming draft message; completion swaps `status` off `'streaming'` which triggers the Markdown render once:

```ts
// token event:
streamContentRef.current += token
setMessages(prev => prev.map(m =>
  m.id === 'streaming' && m.threadId === threadId
    ? { ...m, content: m.content + token } : m))

// done event:
setStreaming(false); setStreamingThreadId(null); streamContentRef.current = ''
```

Chat auto-scroll already keys off `a.messages`, so the paced reveal produces a smooth scroll instead of jumps.

## 5. Composer send fix (same session)

Send now clears the composer optimistically so text goes straight to the prompt:

```ts
const attachmentNote = a.attachments.length
  ? `\n\n[Attached context: ${a.attachments.map(i => i.name).join(', ')}]` : ''
edit('')
 a.clearAttachments()
await a.send(text + attachmentNote, projectId)
```

Failed sends are preserved in `failedSends` for retry via the toast.

---

## How it works end-to-end

1. SSE token → appended to `message.content` (fast, no render cost concern).
2. `useSmoothStream` reveals the text gradually via rAF — steady visual pace regardless of network bursts.
3. Tokens split on whitespace; each new `<span class="stream-token">` fades in once.
4. `overflow-anchor` + existing bottom-pinned auto-scroll = no layout/scroll jumping.
5. On stream end → `status` changes → single swap to `Markdown` render (formatted output appears complete, no mid-stream flicker).

## Verification

- `npx tsc --noEmit` — clean.
- Manual: send a long-form question; watch for steady fade-in pacing, stable scroll, and a clean markdown render at completion.
