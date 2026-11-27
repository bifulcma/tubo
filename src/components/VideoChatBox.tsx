import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, RotateCcw, Send, Square } from 'lucide-react';
import { AiProvider, AppSettings, AI_PROVIDERS, VideoItem } from '../types';
import { TranscriptDigest } from '../searchOrchestrator';
import { loadVideoChat, saveVideoChat, clearVideoChat } from '../storage';
import {
  askVideoChat,
  splitTextWithTimestamps,
  VideoChatMessage,
  VideoChatMeta,
} from '../videoChat';

interface VideoChatBoxProps {
  video: VideoItem;
  provider: AiProvider;
  settings: AppSettings;
  digest: TranscriptDigest | null;
  onSeek: (seconds: number) => void;
}

const SUGGERIMENTI = [
  'Quali sono le tesi principali?',
  'Quali punti critici o limiti emergono?',
  'Spiegami i concetti chiave',
];

function renderWithTimestamps(
  text: string,
  onSeek: (seconds: number) => void,
  keyPrefix: string
): React.ReactNode {
  const parts = splitTextWithTimestamps(text);
  return parts.map((part, idx) =>
    part.type === 'timestamp' ? (
      <button
        key={`${keyPrefix}-ts-${idx}`}
        type="button"
        onClick={() => onSeek(part.seconds)}
        title={`Vai a ${part.label}`}
        className="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded-md font-mono text-xs font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 hover:bg-indigo-500/30 hover:text-indigo-200 light:bg-indigo-50 light:text-indigo-700 light:border-indigo-200 light:hover:bg-indigo-100 transition cursor-pointer align-baseline"
      >
        {part.label}
      </button>
    ) : (
      <React.Fragment key={`${keyPrefix}-tx-${idx}`}>{part.value}</React.Fragment>
    )
  );
}

function renderAssistantContent(
  content: string,
  onSeek: (seconds: number) => void
): React.ReactNode {
  const boldSegments = content.split(/(\*\*[^*\n]+\*\*)/g);
  return boldSegments.map((seg, idx) => {
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return (
        <strong key={`b-${idx}`} className="font-semibold text-white light:text-slate-900">
          {renderWithTimestamps(seg.slice(2, -2), onSeek, `b-${idx}`)}
        </strong>
      );
    }
    return (
      <React.Fragment key={`t-${idx}`}>
        {renderWithTimestamps(seg, onSeek, `t-${idx}`)}
      </React.Fragment>
    );
  });
}

export const VideoChatBox: React.FC<VideoChatBoxProps> = ({
  video,
  provider,
  settings,
  digest,
  onSeek,
}) => {
  const [messages, setMessages] = useState<VideoChatMessage[]>(() => loadVideoChat(video.id));
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [error, setError] = useState('');
  const [meta, setMeta] = useState<VideoChatMeta | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    const saved = loadVideoChat(video.id);
    setMessages(saved);
    setInput('');
    setLoading(false);
    setStreamingText('');
    setError('');
    const lastAssistant = [...saved].reverse().find((m) => m.role === 'assistant' && m.mode);
    setMeta(
      lastAssistant?.mode
        ? { mode: lastAssistant.mode, chunksUsed: lastAssistant.chunksUsed }
        : null
    );
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [video.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, streamingText, loading]);

  const sendQuestion = async (rawText: string) => {
    const question = rawText.trim();
    if (!question || loading) return;

    const historySnapshot = messages;
    const userMsg: VideoChatMessage = {
      role: 'user',
      content: question,
      at: Date.now(),
    };
    const nextWithUser = [...historySnapshot, userMsg];
    setMessages(nextWithUser);
    saveVideoChat(video.id, nextWithUser);
    setInput('');
    setError('');
    setStreamingText('');
    setLoading(true);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    let acc = '';
    try {
      const res = await askVideoChat({
        video,
        provider,
        settings,
        history: historySnapshot,
        question,
        digest,
        signal: ctrl.signal,
        onMeta: (m) => setMeta(m),
        onChunk: (chunk) => {
          acc += chunk;
          setStreamingText(acc);
        },
      });
      const finalText = res.answer || acc;
      const assistantMsg: VideoChatMessage = {
        role: 'assistant',
        content: finalText,
        at: Date.now(),
        mode: res.mode,
        chunksUsed: res.chunksUsed,
      };
      const updated = [...nextWithUser, assistantMsg];
      setMessages(updated);
      saveVideoChat(video.id, updated);
    } catch (err: any) {
      if (err?.name === 'AbortError' || ctrl.signal.aborted) {
        if (acc.trim()) {
          const partialMsg: VideoChatMessage = {
            role: 'assistant',
            content: acc,
            at: Date.now(),
            mode: meta?.mode,
            chunksUsed: meta?.chunksUsed,
          };
          const updated = [...nextWithUser, partialMsg];
          setMessages(updated);
          saveVideoChat(video.id, updated);
        } else {
          setMessages(historySnapshot);
          saveVideoChat(video.id, historySnapshot);
          setInput(question);
        }
      } else {
        setMessages(historySnapshot);
        saveVideoChat(video.id, historySnapshot);
        setInput(question);
        setError(err?.message || 'Errore durante la risposta.');
      }
    } finally {
      if (abortRef.current === ctrl) {
        abortRef.current = null;
      }
      setLoading(false);
      setStreamingText('');
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleClear = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    clearVideoChat(video.id);
    setMessages([]);
    setStreamingText('');
    setError('');
    setLoading(false);
    setMeta(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendQuestion(input);
    }
  };

  const providerName = AI_PROVIDERS[provider]?.name ?? provider;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-indigo-400 light:text-indigo-600" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-300 light:text-indigo-600">
            Chiedi al video
          </h4>
          {meta && (
            <span
              className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-800/90 text-slate-300 border border-slate-700/80 light:bg-slate-100 light:text-slate-600 light:border-slate-200"
              title={
                meta.mode === 'rag' && meta.chunksUsed
                  ? `Ricerca mirata su ${meta.chunksUsed} estratti della trascrizione`
                  : 'Analisi sull’intera trascrizione del video'
              }
            >
              {meta.mode === 'full' ? 'Trascrizione completa' : 'Estratti RAG'}
            </span>
          )}
        </div>

        {messages.length > 0 && !loading && (
          <button
            type="button"
            onClick={handleClear}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-400 hover:text-white hover:bg-slate-800 light:text-slate-600 light:hover:text-slate-900 light:hover:bg-slate-100 transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Nuova chat</span>
          </button>
        )}
      </div>

      {messages.length === 0 && !loading ? (
        <div className="space-y-2.5">
          <p className="text-xs text-slate-400 light:text-slate-600">
            Fai domande sui contenuti del video: {providerName} risponde dalla trascrizione citando i momenti esatti.
          </p>
          <div className="flex flex-wrap gap-2">
            {SUGGERIMENTI.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void sendQuestion(s)}
                className="px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-950/80 text-slate-300 border border-slate-800 hover:border-indigo-500/50 hover:text-white light:bg-slate-50 light:text-slate-700 light:border-slate-200 light:hover:border-indigo-300 light:hover:text-indigo-700 transition cursor-pointer"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div
          ref={scrollRef}
          className="max-h-[420px] overflow-y-auto space-y-3 pr-1"
        >
          {messages.map((m, idx) => (
            <div
              key={`${m.at}-${idx}`}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={
                  m.role === 'user'
                    ? 'max-w-[85%] px-3.5 py-2.5 rounded-2xl rounded-br-sm bg-indigo-600 text-white text-sm leading-relaxed whitespace-pre-wrap'
                    : 'max-w-[95%] px-3.5 py-2.5 rounded-2xl rounded-bl-sm bg-slate-950/90 border border-slate-800 text-slate-200 text-sm leading-relaxed whitespace-pre-wrap light:bg-slate-50 light:border-slate-200 light:text-slate-800'
                }
              >
                {m.role === 'assistant'
                  ? renderAssistantContent(m.content, onSeek)
                  : m.content}
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex justify-start">
              <div className="max-w-[95%] px-3.5 py-2.5 rounded-2xl rounded-bl-sm bg-slate-950/90 border border-slate-800 text-slate-200 text-sm leading-relaxed whitespace-pre-wrap light:bg-slate-50 light:border-slate-200 light:text-slate-800">
                {streamingText ? (
                  renderAssistantContent(streamingText, onSeek)
                ) : (
                  <span className="text-slate-400 animate-pulse">Leggo la trascrizione…</span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <p className="text-sm text-red-400">{error}</p>
      )}

      <div className="flex items-end gap-2">
        <textarea
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={loading}
          placeholder="Chiedi qualcosa su ciò che si dice nel video…"
          className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 resize-none focus:outline-none focus:border-indigo-500 disabled:opacity-60 light:bg-slate-50 light:border-slate-200 light:text-slate-900"
        />
        {loading ? (
          <button
            type="button"
            onClick={handleStop}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold bg-slate-800 hover:bg-slate-700 text-white cursor-pointer shrink-0 light:bg-slate-200 light:text-slate-800 light:hover:bg-slate-300"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Ferma</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void sendQuestion(input)}
            disabled={!input.trim()}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 cursor-pointer shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Chiedi</span>
          </button>
        )}
      </div>
    </div>
  );
};
