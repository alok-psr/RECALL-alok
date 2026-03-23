import { useState, useRef, useEffect } from 'react';
import {
  Mic,
  Search,
  FolderOpen,
  FileText,
  FileImage,
  File,
  X,
  Sparkles,
  ServerCrash,
  Eye,
  AlignLeft,
  Camera,
  Upload,
  Zap,
} from 'lucide-react';

const API_BASE = 'http://localhost:8000';

const glassPanel =
  'rounded-2xl border border-white/[0.08] bg-[rgba(18,22,36,0.55)] backdrop-blur-xl shadow-[0_0_0_1px_rgba(0,123,255,0.06),0_24px_48px_rgba(0,0,0,0.45)]';

function App() {
  const [view, setView] = useState('home');
  const [folderPath, setFolderPath] = useState('');

  const [isIndexing, setIsIndexing] = useState(false);
  const [indexStatus, setIndexStatus] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState('text');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchError, setSearchError] = useState('');

  const [selectedResult, setSelectedResult] = useState(null);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  /** browser = Web Speech API; local = record clip and POST /transcribe (no Google) */
  const [voiceInputMode, setVoiceInputMode] = useState('browser');
  const activeRecognitionRef = useRef(null);
  const speechSupportedRef = useRef(false);
  const searchInputRef = useRef(null);
  const voiceBaseRef = useRef('');
  const voiceFinalRef = useRef('');
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const mediaChunksRef = useRef([]);
  const mediaMimeRef = useRef('audio/webm');
  const discardRecordingRef = useRef(false);

  useEffect(() => {
    speechSupportedRef.current =
      typeof window !== 'undefined' &&
      ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window);
    return () => {
      try {
        activeRecognitionRef.current?.abort?.();
      } catch {
        
      }
      activeRecognitionRef.current = null;
      mediaStreamRef.current?.getTracks?.().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    };
  }, []);

  const voiceErrorMessage = (code) => {
    switch (code) {
      case 'not-allowed':
        return 'Microphone blocked — allow access for this site in your browser settings.';
      case 'audio-capture':
        return 'No microphone detected or it is in use by another app.';
      case 'network':
        return (
          'Chrome could not reach Google’s speech servers (this often happens with VPNs, Pi-hole, corporate firewalls, or DNS filters — even when the rest of the internet works). ' +
          'Press the mic again to record a short clip; Recall will transcribe it locally via the backend.'
        );
      case 'service-not-allowed':
        return 'Voice input is not allowed on this origin. Use https:// or http://localhost.';
      case 'language-not-supported':
        return 'This language is not supported for speech — try a different browser or system language.';
      case 'aborted':
      case 'no-speech':
        return '';
      default:
        return code ? `Voice input error: ${code}` : 'Voice input failed. Try again.';
    }
  };

  const stopMediaStream = () => {
    mediaStreamRef.current?.getTracks?.().forEach((t) => t.stop());
    mediaStreamRef.current = null;
  };

  const startLocalRecording = async () => {
    setVoiceError('');
    discardRecordingRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      mediaMimeRef.current = mime;
      const mr = new MediaRecorder(stream, { mimeType: mime });
      mediaChunksRef.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size) mediaChunksRef.current.push(e.data);
      };
      mr.onstop = async () => {
        stopMediaStream();
        setIsListening(false);
        mediaRecorderRef.current = null;
        if (discardRecordingRef.current) {
          discardRecordingRef.current = false;
          requestAnimationFrame(() => searchInputRef.current?.focus());
          return;
        }
        const blob = new Blob(mediaChunksRef.current, { type: mediaMimeRef.current });
        if (blob.size < 200) {
          setVoiceError('Recording was too short.');
          requestAnimationFrame(() => searchInputRef.current?.focus());
          return;
        }
        setIsTranscribing(true);
        try {
          const fd = new FormData();
          fd.append('audio', blob, 'voice.webm');
          const res = await fetch(`${API_BASE}/transcribe`, { method: 'POST', body: fd });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            const detail = data.detail;
            const msg =
              typeof detail === 'string'
                ? detail
                : Array.isArray(detail)
                  ? detail.map((d) => d.msg || d).join(' ')
                  : 'Transcription failed';
            throw new Error(msg);
          }
          const text = (data.text || '').trim();
          if (text) {
            setSearchQuery((prev) => {
              const spacer = prev && !prev.endsWith(' ') ? ' ' : '';
              return prev + spacer + text;
            });
          }
        } catch (e) {
          setVoiceError(e?.message || 'Local transcription failed. Install ffmpeg and openai-whisper, then restart the API.');
        } finally {
          setIsTranscribing(false);
          requestAnimationFrame(() => searchInputRef.current?.focus());
        }
      };
      mediaRecorderRef.current = mr;
      mr.start(250);
      setIsListening(true);
      searchInputRef.current?.focus();
    } catch {
      setVoiceError('Could not access the microphone for recording.');
      setIsListening(false);
    }
  };

  const startBrowserRecognition = () => {
    try {
      activeRecognitionRef.current?.abort?.();
    } catch {
      
    }
    activeRecognitionRef.current = null;

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SpeechRecognition();
    rec.continuous = false;
    rec.interimResults = true;
    const lang = (navigator.language || 'en-US').replace('_', '-');
    rec.lang = /^en/i.test(lang) ? lang : 'en-US';

    voiceBaseRef.current = searchQuery;
    voiceFinalRef.current = '';

    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const piece = e.results[i][0].transcript;
        if (e.results[i].isFinal) {
          voiceFinalRef.current += piece;
        } else {
          interim += piece;
        }
      }
      const base = voiceBaseRef.current;
      const built = voiceFinalRef.current + interim;
      const spacer =
        base.length > 0 && built.length > 0 && !base.endsWith(' ') && !built.startsWith(' ') ? ' ' : '';
      setSearchQuery(base + spacer + built);
    };

    rec.onerror = (ev) => {
      if (ev.error === 'network') {
        setVoiceInputMode('local');
        setVoiceError(voiceErrorMessage('network'));
      } else {
        const msg = voiceErrorMessage(ev.error);
        if (msg) setVoiceError(msg);
      }
      setIsListening(false);
      if (activeRecognitionRef.current === rec) activeRecognitionRef.current = null;
    };

    rec.onend = () => {
      setIsListening(false);
      if (activeRecognitionRef.current === rec) activeRecognitionRef.current = null;
      requestAnimationFrame(() => searchInputRef.current?.focus());
    };

    activeRecognitionRef.current = rec;
    try {
      rec.start();
      setIsListening(true);
      searchInputRef.current?.focus();
    } catch (err) {
      activeRecognitionRef.current = null;
      setIsListening(false);
      const name = err?.name || '';
      const message = err?.message || '';
      if (name === 'InvalidStateError' || /already started|recognition has already started/i.test(message)) {
        setVoiceError('Voice is already active — wait a moment and try again.');
      } else {
        setVoiceError(message || 'Could not start microphone. Try again.');
      }
    }
  };

  const handleMicClick = () => {
    if (isTranscribing) return;

    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
      return;
    }

    if (isListening && activeRecognitionRef.current) {
      try {
        activeRecognitionRef.current.stop();
      } catch {
        
      }
      return;
    }

    setVoiceError('');

    if (voiceInputMode === 'local') {
      startLocalRecording();
      return;
    }

    if (!speechSupportedRef.current) {
      setVoiceInputMode('local');
      setVoiceError('This browser has no Web Speech API — using local recording instead.');
      startLocalRecording();
      return;
    }

    startBrowserRecognition();
  };

  const pickFolder = async () => {
    try {
      const res = await fetch(`${API_BASE}/pick_folder`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (data.folder_path) {
        setFolderPath(data.folder_path);
        setIndexStatus('');
      }
    } catch {
      alert('Error selecting folder. Ensure backend is running.');
    }
  };

  const indexFolder = async () => {
    if (!folderPath) return;
    setIsIndexing(true);
    setIndexStatus('indexing');
    try {
      const res = await fetch(`${API_BASE}/index_files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_path: folderPath }),
      });
      if (!res.ok) throw new Error();
      setIndexStatus('done');
    } catch {
      setIndexStatus('error');
    } finally {
      setIsIndexing(false);
    }
  };

  const performSearch = async (e) => {
    if (e) e.preventDefault();
    if (!searchQuery.trim()) return;

    setIsSearching(true);
    setSearchError('');
    setSearchResults([]);

    try {
      if (searchMode === 'text') {
        const res = await fetch(`${API_BASE}/ocr_search?qry=${encodeURIComponent(searchQuery)}`);
        if (!res.ok) throw new Error();
        const data = await res.json();
        const normalized = (data || []).map((i) => ({
          path: i.file_path,
          filename: i.file_path.split('/').pop(),
          matchType: 'text',
        }));
        setTimeout(() => setSearchResults(normalized), 50);
      } else {
        const res = await fetch(
          `${API_BASE}/full_search?qry=${encodeURIComponent(searchQuery)}&folder_path=${encodeURIComponent(folderPath)}`
        );
        if (!res.ok) throw new Error();
        const data = await res.json();

        const clipPaths = new Set(data.clip_path || []);
        const ocrPaths = new Set(data.ocr_path || []);
        const allPaths = new Set([...clipPaths, ...ocrPaths]);

        const normalized = [...allPaths].map((p) => ({
          path: p,
          filename: p.split('/').pop(),
          matchType:
            clipPaths.has(p) && ocrPaths.has(p) ? 'both' : clipPaths.has(p) ? 'visual' : 'text',
        }));

        const order = { both: 0, visual: 1, text: 2 };
        normalized.sort((a, b) => order[a.matchType] - order[b.matchType]);

        setTimeout(() => setSearchResults(normalized), 50);
      }
    } catch {
      setSearchError('Search failed. Check terminal for backend issues.');
    } finally {
      setIsSearching(false);
    }
  };

  const getFileIcon = (filename) => {
    if (!filename) return <File className="h-6 w-6 text-white/35" />;
    const ext = filename.split('.').pop().toLowerCase();
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'tiff', 'bmp'].includes(ext))
      return <FileImage className="h-6 w-6 text-white/35" />;
    if (['txt', 'md', 'pdf', 'csv', 'json'].includes(ext))
      return <FileText className="h-6 w-6 text-white/35" />;
    return <File className="h-6 w-6 text-white/35" />;
  };

  const isImageFile = (filename) => {
    if (!filename) return false;
    return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'tiff', 'bmp'].includes(
      filename.split('.').pop().toLowerCase()
    );
  };

  const isPdfFile = (filename) => {
    if (!filename) return false;
    return filename.split('.').pop().toLowerCase() === 'pdf';
  };

  const matchTag = {
    visual: {
      label: 'Visual',
      icon: <Eye className="h-2.5 w-2.5" />,
      style: 'bg-[#007bff]/15 text-[#5eb0ff] border-[#007bff]/35',
    },
    text: {
      label: 'Text',
      icon: <AlignLeft className="h-2.5 w-2.5" />,
      style: 'bg-white/[0.06] text-[#9ca3af] border-white/[0.12]',
    },
    both: {
      label: 'Both',
      icon: <Sparkles className="h-2.5 w-2.5" />,
      style: 'bg-[#6366f1]/15 text-[#a5b4fc] border-[#6366f1]/35',
    },
  };

  const ResultCard = ({ result }) => {
    const tag = matchTag[result.matchType];
    return (
      <div
        onClick={() => setSelectedResult(result)}
        className={`group relative flex h-44 cursor-pointer flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[rgba(16,20,32,0.7)] backdrop-blur-md transition-all duration-150 hover:border-[#007bff]/40 hover:shadow-[0_0_24px_rgba(0,123,255,0.12)]`}
      >
        {result.matchType && (
          <div
            className={`absolute left-2 top-2 z-10 flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${tag.style}`}
          >
            {tag.icon}
            {tag.label}
          </div>
        )}

        <div className="flex flex-1 items-center justify-center bg-[#080a12]/80 p-4">
          {isImageFile(result.filename) ? (
            <img
              src={`${API_BASE}/file?path=${encodeURIComponent(result.path)}`}
              alt={result.filename}
              className="max-h-full max-w-full object-contain"
              onError={(e) => {
                e.target.style.display = 'none';
              }}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center">{getFileIcon(result.filename)}</div>
          )}
        </div>

        <div className="border-t border-white/[0.06] p-2.5 transition-colors duration-150 group-hover:bg-[#007bff]/[0.04]">
          <p className="truncate font-mono text-xs text-[#9ca3af]" title={result.filename}>
            {result.filename}
          </p>
        </div>
      </div>
    );
  };

  const backToSearchMenu = () => {
    setSelectedResult(null);
    setSearchQuery('');
    setSearchResults([]);
    setSearchError('');
    setIsSearching(false);
    requestAnimationFrame(() => searchInputRef.current?.focus());
  };

  const showSearchHero =
    view === 'search' && !searchQuery.trim() && searchResults.length === 0 && !isSearching && !searchError;

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#0a0c14] font-sans text-white">
      <div
        className="pointer-events-none fixed inset-0 opacity-90"
        style={{
          background:
            'radial-gradient(ellipse 80% 50% at 50% -20%, rgba(0, 123, 255, 0.18), transparent 55%), radial-gradient(ellipse 60% 40% at 100% 50%, rgba(0, 123, 255, 0.06), transparent 50%), radial-gradient(ellipse 50% 30% at 0% 80%, rgba(99, 102, 241, 0.08), transparent 45%)',
        }}
      />

      {/* ── HOME ── */}
      {view === 'home' && (
        <div className="relative z-10 mx-auto w-full max-w-2xl px-6 pb-20 pt-14" style={{ animation: 'fadeIn 0.2s ease' }}>
          <header className="mb-10 text-center sm:text-left">
            <h1 className="text-2xl font-bold tracking-tight text-white">Recall</h1>
            <p className="mt-1 text-sm text-[#9ca3af]">Find anything in your files — instantly.</p>
          </header>

          <div className={`${glassPanel} p-8 sm:p-10`}>
            <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#007bff]/15 shadow-[0_0_40px_rgba(0,123,255,0.35)] ring-1 ring-[#007bff]/25">
              <FolderOpen className="h-8 w-8 text-[#007bff]" strokeWidth={1.75} />
            </div>
            <h2 className="text-center text-xl font-bold text-white sm:text-2xl">Index your library</h2>
            <p className="mx-auto mt-2 max-w-md text-center text-sm leading-relaxed text-[#9ca3af]">
              Choose a folder to scan documents and images. We&apos;ll vectorize content so you can search with text or
              AI-powered visual queries.
            </p>
            <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={pickFolder}
                className="inline-flex items-center justify-center gap-2 rounded-full bg-[#007bff] px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(0,123,255,0.35)] transition hover:bg-[#0066dd] active:scale-[0.98]"
              >
                <FolderOpen className="h-4 w-4" />
                Select folder
              </button>
              {folderPath && (
                <button
                  type="button"
                  onClick={() => setView('search')}
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-[#12151f] px-6 py-3 text-sm font-semibold text-white transition hover:border-white/20 hover:bg-[#1a1f2e]"
                >
                  <Search className="h-4 w-4 text-[#007bff]" />
                  Open search
                </button>
              )}
            </div>

            {folderPath && (
              <div className="mt-8 space-y-4" style={{ animation: 'fadeSlideIn 0.2s ease' }}>
                <div className="rounded-xl border border-white/[0.08] bg-[#080a12]/60 p-3 font-mono text-xs leading-relaxed text-[#9ca3af] break-all">
                  {folderPath}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={indexFolder}
                    disabled={isIndexing}
                    className="rounded-full bg-[#007bff] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_4px_16px_rgba(0,123,255,0.25)] transition hover:bg-[#0066dd] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isIndexing ? 'Indexing…' : indexStatus === 'done' ? 'Done ✓' : 'Index folder'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('search')}
                    className="rounded-full border border-[#007bff]/50 bg-transparent px-5 py-2.5 text-sm font-semibold text-[#5eb0ff] transition hover:bg-[#007bff]/10"
                  >
                    Go to search →
                  </button>
                </div>
                {indexStatus === 'error' && (
                  <p className="flex items-center gap-2 text-sm text-red-400">
                    <ServerCrash className="h-4 w-4 shrink-0" /> Indexing failed. Check backend logs.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {[
              { icon: FolderOpen, title: 'Pick folder', desc: 'Choose a folder to scan your library.' },
              { icon: Upload, title: 'Index', desc: 'Run OCR + embeddings so search is instant.' },
              { icon: Zap, title: 'Search', desc: 'Find files by text or visual intent.' },
            ].map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                className="rounded-xl border border-white/[0.08] bg-[rgba(16,20,32,0.45)] p-4 backdrop-blur-md"
              >
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-[#007bff]/12 ring-1 ring-[#007bff]/20">
                  <Icon className="h-5 w-5 text-[#007bff]" strokeWidth={1.75} />
                </div>
                <h3 className="text-sm font-bold text-white">{title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-[#9ca3af]">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── SEARCH ── */}
      {view === 'search' && (
        <div
          className="relative z-10 mx-auto flex w-full max-w-4xl flex-col px-6 pb-24 pt-10"
          style={{ minHeight: '100vh', animation: 'fadeIn 0.2s ease' }}
        >
          <div className="mb-8 flex shrink-0 items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => setView('home')}
              className="text-sm text-[#9ca3af] transition hover:text-white"
            >
              ← Back
            </button>
            <div className="hidden max-w-[14rem] truncate font-mono text-[10px] text-[#9ca3af]/80 sm:block" title={folderPath}>
              {folderPath}
            </div>
          </div>

          <div className="mx-auto w-full max-w-2xl shrink-0">
            <form onSubmit={performSearch} className="relative">
              <div
                className={`rounded-2xl p-[2px] transition-[box-shadow] duration-300 ${
                  isListening || isTranscribing
                    ? 'shadow-[0_0_0_2px_rgba(0,123,255,0.85),0_0_28px_rgba(0,123,255,0.35)]'
                    : ''
                }`}
              >
                <div className="relative rounded-2xl">
                  <div className="pointer-events-none absolute left-4 top-1/2 z-1 -translate-y-1/2">
                    <Search
                      className={`h-5 w-5 transition-colors ${isListening || isTranscribing ? 'text-[#007bff]' : 'text-[#9ca3af]'}`}
                    />
                  </div>
                  <input
                    ref={searchInputRef}
                    type="text"
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => {
                      if (voiceError) setVoiceError('');
                      const v = e.target.value;
                      if (mediaRecorderRef.current?.state === 'recording') {
                        discardRecordingRef.current = true;
                        try {
                          mediaRecorderRef.current.stop();
                        } catch {
                          
                        }
                        stopMediaStream();
                        mediaRecorderRef.current = null;
                        setIsListening(false);
                      }
                      if (isListening && activeRecognitionRef.current) {
                        try {
                          activeRecognitionRef.current.stop();
                        } catch {
                          
                        }
                        setIsListening(false);
                        voiceBaseRef.current = '';
                        voiceFinalRef.current = '';
                      }
                      setSearchQuery(v);
                    }}
                    placeholder={
                      isTranscribing
                        ? 'Transcribing on your machine…'
                        : isListening && voiceInputMode === 'local'
                          ? 'Recording… click the mic when you are done'
                          : isListening
                            ? 'Listening… words appear here as you speak'
                            : 'Search your documents, images, and files…'
                    }
                    aria-label="Search query"
                    className={`w-full rounded-2xl border bg-[rgba(16,20,32,0.65)] py-4 pl-12 pr-[3.25rem] text-base text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-xl outline-none transition placeholder:text-[#9ca3af]/70 focus:ring-2 focus:ring-[#007bff]/20 ${
                      isListening || isTranscribing
                        ? 'border-[#007bff]/60 focus:border-[#007bff] focus:ring-[#007bff]/30'
                        : 'border-white/[0.1] focus:border-[#007bff]/50'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={handleMicClick}
                    disabled={isTranscribing}
                    title={
                      isTranscribing
                        ? 'Transcribing…'
                        : isListening
                          ? voiceInputMode === 'local'
                            ? 'Stop recording'
                            : 'Stop listening'
                          : voiceInputMode === 'local'
                            ? 'Record voice (local)'
                            : 'Voice input'
                    }
                    aria-pressed={isListening}
                    aria-busy={isTranscribing}
                    aria-label={
                      isTranscribing
                        ? 'Transcribing'
                        : isListening
                          ? 'Stop voice input'
                          : 'Start voice input'
                    }
                    className={`absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl border transition disabled:cursor-wait disabled:opacity-60 ${
                      isListening || isTranscribing
                        ? 'voice-mic-active border-[#007bff] bg-[#007bff]/25 text-white shadow-[0_0_20px_rgba(0,123,255,0.55)]'
                        : 'border-white/[0.1] bg-[#12151f] text-[#007bff] hover:border-[#007bff]/30'
                    }`}
                  >
                    <Mic className={`h-5 w-5 ${isListening || isTranscribing ? 'scale-110' : ''}`} />
                  </button>
                </div>
              </div>
              {(isListening || isTranscribing) && (
                <div
                  className="mt-3 flex flex-col gap-2 rounded-xl border border-[#007bff]/35 bg-[#007bff]/10 px-3 py-2.5 text-sm text-[#5eb0ff] backdrop-blur-sm"
                  role="status"
                  aria-live="polite"
                >
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#007bff] opacity-75" />
                      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#007bff]" />
                    </span>
                    <span className="font-medium text-white">
                      {isTranscribing ? 'Transcribing locally' : voiceInputMode === 'local' ? 'Recording' : 'Listening'}
                    </span>
                    <span className="text-[#9ca3af]">
                      {isTranscribing
                        ? '— Whisper is running on the Recall API (first run may download a small model).'
                        : voiceInputMode === 'local'
                          ? '— speak your search; click the mic again to stop and transcribe.'
                          : '— speak your search; text fills the field above. Click the mic to stop.'}
                    </span>
                  </div>
                </div>
              )}
              {voiceError && !isListening && !isTranscribing && (
                <div className="mt-2 space-y-2" role="alert">
                  <p className="text-sm text-amber-200/90">{voiceError}</p>
                  {voiceInputMode === 'local' && speechSupportedRef.current && (
                    <button
                      type="button"
                      className="text-xs font-medium text-[#5eb0ff] underline decoration-[#007bff]/50 underline-offset-2 hover:text-white"
                      onClick={() => {
                        setVoiceInputMode('browser');
                        setVoiceError('');
                      }}
                    >
                      Try browser speech again
                    </button>
                  )}
                </div>
              )}
            </form>

            <div className="mt-5 inline-flex rounded-full border border-white/[0.08] bg-[rgba(12,14,22,0.6)] p-1 backdrop-blur-md">
              <button
                type="button"
                onClick={() => setSearchMode('smart')}
                className={`rounded-full px-5 py-2 text-sm font-semibold transition ${
                  searchMode === 'smart'
                    ? 'bg-[#007bff] text-white shadow-[0_4px_14px_rgba(0,123,255,0.35)]'
                    : 'text-[#9ca3af] hover:text-white'
                }`}
              >
                Full Scan
              </button>
              <button
                type="button"
                onClick={() => setSearchMode('text')}
                className={`rounded-full px-5 py-2 text-sm font-semibold transition ${
                  searchMode === 'text'
                    ? 'bg-[#007bff] text-white shadow-[0_4px_14px_rgba(0,123,255,0.35)]'
                    : 'text-[#9ca3af] hover:text-white'
                }`}
              >
                Scan docs
              </button>
            </div>
          </div>

          {showSearchHero && (
            <div className={`${glassPanel} mx-auto mt-10 w-full max-w-2xl p-8 sm:p-10`} style={{ animation: 'fadeSlideIn 0.25s ease' }}>
              <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-[#007bff]/15 shadow-[0_0_48px_rgba(0,123,255,0.4)] ring-1 ring-[#007bff]/30">
                {searchMode === 'smart' ? (
                  <Camera className="h-9 w-9 text-[#007bff]" strokeWidth={1.5} />
                ) : (
                  <FileText className="h-9 w-9 text-[#007bff]" strokeWidth={1.5} />
                )}
              </div>
              <h2 className="text-center text-2xl font-bold text-white">
                {searchMode === 'smart' ? 'Ready to scan images' : 'Ready to scan documents'}
              </h2>
              <p className="mx-auto mt-2 max-w-md text-center text-sm leading-relaxed text-[#9ca3af]">
                {searchMode === 'smart'
                  ? 'Use natural language to find files by visual content. Requires an indexed folder.'
                  : 'Search inside text and OCR across your files. Great for PDFs, notes, and screenshots with text.'}
              </p>
              <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => searchInputRef.current?.focus()}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-[#007bff] px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(0,123,255,0.35)] transition hover:bg-[#0066dd]"
                >
                  <Camera className="h-4 w-4" />
                  Start searching
                </button>
                <button
                  type="button"
                  onClick={pickFolder}
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-[#12151f] px-6 py-3 text-sm font-semibold text-white transition hover:border-white/20 hover:bg-[#1a1f2e]"
                >
                  <Upload className="h-4 w-4 text-[#007bff]" />
                  Choose folder
                </button>
              </div>
            </div>
          )}

          <div className="mt-10 min-h-0 flex-1 overflow-y-auto">
            {!showSearchHero && !isSearching && !isListening && !isTranscribing && (searchQuery.trim() || searchResults.length > 0) && (
              <div className="mb-6 flex items-center justify-center">
                <button
                  type="button"
                  onClick={backToSearchMenu}
                  className="inline-flex items-center gap-2 rounded-full border border-white/[0.12] bg-[#12151f] px-5 py-2.5 text-sm font-semibold text-white transition hover:border-white/20 hover:bg-[#1a1f2e]"
                >
                  <Search className="h-4 w-4 text-[#007bff]" />
                  Back to search menu
                </button>
              </div>
            )}
            {isSearching ? (
              <div className="flex h-40 items-center justify-center">
                <div className="flex items-center gap-3 font-mono text-sm text-[#9ca3af]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#007bff]" style={{ animation: 'bounce 0.5s infinite' }} />
                  Searching…
                </div>
              </div>
            ) : searchError ? (
              <div className="mt-10 text-center font-mono text-sm text-red-400">{searchError}</div>
            ) : searchResults.length > 0 ? (
              <div className="grid grid-cols-2 gap-3 pb-8 sm:grid-cols-3 md:grid-cols-4" style={{ animation: 'fadeIn 0.2s ease' }}>
                {searchResults.map((result, idx) => (
                  <ResultCard key={idx} result={result} />
                ))}
              </div>
            ) : searchQuery && !isSearching ? (
              <div className="mt-20 text-center font-mono text-sm text-[#9ca3af]/80">No results found.</div>
            ) : null}
          </div>
        </div>
      )}

      {/* ── PREVIEW ── */}
      {selectedResult && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a0c14]/92 backdrop-blur-md"
          style={{ animation: 'fadeIn 0.15s ease' }}
        >
          <button
            type="button"
            onClick={() => setSelectedResult(null)}
            className="absolute right-6 top-6 rounded-lg p-2 text-[#9ca3af] transition hover:bg-white/5 hover:text-white"
            aria-label="Close"
          >
            <X className="h-6 w-6" />
          </button>
          <div className="flex h-[80vh] w-full max-w-4xl flex-col px-6">
            <div className="mb-4 self-start break-all rounded-xl border border-[#007bff]/25 bg-[#007bff]/10 px-4 py-2 font-mono text-xs text-[#5eb0ff]">
              {selectedResult.path}
            </div>
            <div className="flex flex-1 items-center justify-center overflow-hidden rounded-2xl border border-white/[0.1] bg-[#080a12]/90 p-8 shadow-[inset_0_0_0_1px_rgba(0,123,255,0.06)]">
              {isImageFile(selectedResult.filename) ? (
                <img
                  src={`${API_BASE}/file?path=${encodeURIComponent(selectedResult.path)}`}
                  alt={selectedResult.filename}
                  className="max-h-full max-w-full object-contain"
                  onError={(e) => {
                    e.target.style.display = 'none';
                  }}
                />
              ) : isPdfFile(selectedResult.filename) ? (
                <iframe
                  src={`${API_BASE}/file?path=${encodeURIComponent(selectedResult.path)}`}
                  title={selectedResult.filename}
                  className="h-full w-full"
                />
              ) : (
                <div className="flex flex-col items-center gap-4 text-[#9ca3af]">
                  {getFileIcon(selectedResult.filename)}
                  <span className="font-mono text-xs">Preview not available for this file type</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes fadeSlideIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes bounce { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
        @keyframes voiceMicPulse {
          0%, 100% { box-shadow: 0 0 16px rgba(0, 123, 255, 0.45), 0 0 0 1px rgba(0, 123, 255, 0.4); }
          50% { box-shadow: 0 0 28px rgba(0, 123, 255, 0.75), 0 0 0 1px rgba(0, 123, 255, 0.65); }
        }
        .voice-mic-active { animation: voiceMicPulse 1.1s ease-in-out infinite; }
        *::-webkit-scrollbar { width: 6px; height: 6px; }
        *::-webkit-scrollbar-thumb { background: rgba(0, 123, 255, 0.25); border-radius: 999px; }
      `}</style>
    </div>
  );
}

export default App;
