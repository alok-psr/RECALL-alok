import { createElement, useState, useRef, useEffect } from 'react';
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
import { Capacitor } from '@capacitor/core';

const API_BASE = 'http://localhost:8000';
const isMobile = Capacitor.isNativePlatform();

const glassPanel =
  'rounded-2xl border border-white/[0.08] bg-[rgba(18,22,36,0.55)] backdrop-blur-xl shadow-[0_0_0_1px_rgba(0,123,255,0.06),0_24px_48px_rgba(0,0,0,0.45)]';

function App() {
  const [view, setView] = useState('home');
  const [folderPath, setFolderPath] = useState('');
  const [folderId, setFolderId] = useState(null);

  const [isIndexing, setIsIndexing] = useState(false);
  const [indexStatus, setIndexStatus] = useState('');
  const [indexProgress, setIndexProgress] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState(isMobile ? 'text' : 'all');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchError, setSearchError] = useState('');
  const [searchWarning, setSearchWarning] = useState('');
  const [pickerError, setPickerError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const requestId = useRef(0);

  const [selectedResult, setSelectedResult] = useState(null);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState('');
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
      try { activeRecognitionRef.current?.abort?.(); } catch { /* Already stopped or unavailable. */ }
      activeRecognitionRef.current = null;
      mediaStreamRef.current?.getTracks?.().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    };
  }, []);
  const voiceErrorMessage = (code) => {
    switch (code) {
      case 'not-allowed': return 'Microphone blocked — allow access in browser settings.';
      case 'audio-capture': return 'No microphone detected or it is in use by another app.';
      case 'network':
        return 'Chrome could not reach Google speech servers. Press mic again to record locally via the backend.';
      case 'service-not-allowed': return 'Voice input not allowed on this origin.';
      case 'language-not-supported': return 'Language not supported — try a different browser.';
      case 'aborted':
      case 'no-speech': return '';
      default: return code ? `Voice input error: ${code}` : 'Voice input failed. Try again.';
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
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      mediaMimeRef.current = mime;
      const mr = new MediaRecorder(stream, { mimeType: mime });
      mediaChunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data.size) mediaChunksRef.current.push(e.data); };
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
            const msg = typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map((d) => d.msg || d).join(' ') : 'Transcription failed';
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
          setVoiceError(e?.message || 'Local transcription failed. Install ffmpeg and openai-whisper.');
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
      setVoiceError('Could not access the microphone.');
      setIsListening(false);
    }
  };

  const startBrowserRecognition = () => {
    try { activeRecognitionRef.current?.abort?.(); } catch { /* Already stopped or unavailable. */ }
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
        if (e.results[i].isFinal) voiceFinalRef.current += piece;
        else interim += piece;
      }
      const base = voiceBaseRef.current;
      const built = voiceFinalRef.current + interim;
      const spacer = base.length > 0 && built.length > 0 && !base.endsWith(' ') && !built.startsWith(' ') ? ' ' : '';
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
      setVoiceError(err?.message || 'Could not start microphone.');
    }
  };

  const handleMicClick = () => {
    if (isTranscribing) return;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
      return;
    }
    if (isListening && activeRecognitionRef.current) {
      try { activeRecognitionRef.current.stop(); } catch { /* Already stopped or unavailable. */ }
      return;
    }
    setVoiceError('');
    if (voiceInputMode === 'local') { startLocalRecording(); return; }
    if (!speechSupportedRef.current) {
      setVoiceInputMode('local');
      setVoiceError('No Web Speech API — using local recording instead.');
      startLocalRecording();
      return;
    }
    startBrowserRecognition();
  };

  useEffect(() => {
    if (isMobile) return;
    const controller = new AbortController();
    const id = window.localStorage.getItem('recall.folder');
    if (id) {
      fetch(`${API_BASE}/folders`, { signal: controller.signal })
        .then((response) => (response.ok ? response.json() : []))
        .then((folders) => {
          const remembered = folders.find((item) => String(item.id) === id);
          if (remembered) {
            setFolderId((current) => current ?? remembered.id);
            setFolderPath((current) => current || remembered.path);
          }
        }).catch(() => {});
    }
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedResult) return;
    const key = (event) => {
      if (event.key === 'Escape') setSelectedResult(null);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [selectedResult]);

  const openResult = async (result, reveal = false) => {
    setPreviewError('');
    try {
      const response = await fetch(`${API_BASE}/file/${result.id}/open?reveal=${reveal}`, { method: 'POST' });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.detail);
      }
    } catch (error) {
      setPreviewError(error.message || 'Could not open the file.');
    }
  };

  // ───── FOLDER PICKER (desktop only) ─────
  const pickFolder = async () => {
    setPickerError('');
    try {
      const res = await fetch(`${API_BASE}/pick_folder`, { method: 'POST' });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (data.folder) {
        window.localStorage.setItem('recall.folder', String(data.folder.id));
        requestId.current += 1;
        setFolderId(data.folder.id);
        setFolderPath(data.folder.path);
        setIndexStatus('');
        setIndexProgress(null);
        setSearchResults([]);
        setSearchWarning('');
        setSearchError('');
        setIsSearching(false);
      }
    } catch {
      setPickerError('Could not open the desktop folder picker. Check that Recall is running.');
    }
  };

  // ───── INDEX FOLDER (desktop) ─────
  const indexFolder = async () => {
    if (!folderPath) return;
    setIsIndexing(true); setIndexStatus('indexing');
    try {
      const res = await fetch(`${API_BASE}/index_files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_id: folderId }),
      });
      if (!res.ok) throw new Error();
      const submitted = await res.json();
      setIndexProgress(null);
      while (true) {
        const status = await fetch(`${API_BASE}/index_jobs/${submitted.id}`);
        if (!status.ok) throw new Error();
        const job = await status.json();
        setIndexProgress(job);
        if (job.status === 'error') throw new Error();
        if (job.status === 'done') break;
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
      setIndexStatus('done');
    } catch { setIndexStatus('error'); }
    finally { setIsIndexing(false); }
  };

  // ───── UPLOAD FILES (mobile) ─────
  const uploadFiles = async (e) => {
    const files = e.target.files;
    if (!files.length) return;
    setIsIndexing(true); setIndexStatus('indexing');
    try {
      const formData = new FormData();
      for (const file of files) formData.append('files', file);
      const res = await fetch(`${API_BASE}/upload`, { method: 'POST', body: formData });
      if (!res.ok) throw new Error();
      setIndexStatus('done');
      const data = await res.json();
      setFolderId(data.folder.id);
      setFolderPath(data.folder.path);
    } catch { setIndexStatus('error'); }
    finally { setIsIndexing(false); }
  };

  // ───── SEARCH ─────
  const performSearch = async (e, mode = searchMode) => {
    if (e) e.preventDefault();
    if (!searchQuery.trim() || !folderId) return;
    const current = ++requestId.current;
    setIsSearching(true); setSearchError(''); setSearchWarning(''); setSearchResults([]);
    try {
      const params = new URLSearchParams({ q: searchQuery, folder_id: folderId, mode });
      const res = await fetch(`${API_BASE}/search?${params}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (current !== requestId.current) return;
      if (data.visual_unavailable && mode !== 'text') setSearchWarning(
        mode === 'visual' ? 'No visual index is available. Re-index this folder or choose Text.' : 'Showing text matches. No visual index is available for this folder.',
      );
      setSearchResults(data.results.map((row) => ({
        id: row.id,
        path: row.file_path,
        filename: row.file_path.split(/[\\/]/).pop(),
        matchType: row.match_type,
        excerpt: row.excerpt,
      })));
    } catch { if (current === requestId.current) setSearchError('Search failed. Check that Recall is running and the folder is available.'); }
    finally { if (current === requestId.current) setIsSearching(false); }
  };

  const getFileIcon = (filename) => {
    if (!filename) return <File className="h-6 w-6 text-white/35" />;
    const ext = filename.split('.').pop().toLowerCase();
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'tiff', 'bmp'].includes(ext)) return <FileImage className="h-6 w-6 text-white/35" />;
    if (['txt', 'md', 'pdf', 'csv', 'json'].includes(ext)) return <FileText className="h-6 w-6 text-white/35" />;
    return <File className="h-6 w-6 text-white/35" />;
  };

  const isImageFile = (filename) => {
    if (!filename) return false;
    return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'tiff', 'bmp'].includes(filename.split('.').pop().toLowerCase());
  };

  const isPdfFile = (filename) => {
    if (!filename) return false;
    return filename.split('.').pop().toLowerCase() === 'pdf';
  };

  const matchTag = {
    visual: { label: 'Visual', icon: <Eye className="h-2.5 w-2.5" />, style: 'bg-[#007bff]/15 text-[#5eb0ff] border-[#007bff]/35' },
    text:   { label: 'Text',   icon: <AlignLeft className="h-2.5 w-2.5" />, style: 'bg-white/[0.06] text-[#9ca3af] border-white/[0.12]' },
    both:   { label: 'Both',   icon: <Sparkles className="h-2.5 w-2.5" />, style: 'bg-[#6366f1]/15 text-[#a5b4fc] border-[#6366f1]/35' },
  };

  const renderResultCard = (result) => {
    const tag = matchTag[result.matchType];
    return (
      <button
        type="button" key={result.id} data-search-result
        onClick={() => { setPreviewError(''); setSelectedResult(result); }}
        className="group relative flex h-48 text-left focus-visible:outline focus-visible:outline-[#5eb0ff] cursor-pointer flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[rgba(16,20,32,0.7)] backdrop-blur-md transition-all duration-150 hover:border-[#007bff]/40 hover:shadow-[0_0_24px_rgba(0,123,255,0.12)]"
      >
        {result.matchType && (
          <div className={`absolute left-2 top-2 z-10 flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${tag.style}`}>
            {tag.icon}{tag.label}
          </div>
        )}
        <div className="flex flex-1 items-center justify-center bg-[#080a12]/80 p-4">
          {isImageFile(result.filename) ? (
            <img
              src={`${API_BASE}/file/${result.id}`}
              alt="" loading="lazy"
              className="max-h-full max-w-full object-contain"
              onError={(e) => { e.target.style.display = 'none'; }}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center">{getFileIcon(result.filename)}</div>
          )}
        </div>
        <div className="border-t border-white/[0.06] p-2.5 transition-colors duration-150 group-hover:bg-[#007bff]/[0.04]">
          <p className="truncate font-mono text-xs text-[#9ca3af]" title={result.filename}>{result.filename}</p>
          {result.excerpt && <p className="mt-1 line-clamp-2 text-xs text-white/70">{result.excerpt}</p>}
        </div>
      </button>
    );
  };

  const backToSearchMenu = () => {
    requestId.current += 1;
    setSelectedResult(null); setSearchQuery(''); setSearchResults([]); setSearchError(''); setSearchWarning(''); setIsSearching(false);
    requestAnimationFrame(() => searchInputRef.current?.focus());
  };

  const showSearchHero = view === 'search' && !searchQuery.trim() && searchResults.length === 0 && !isSearching && !searchError;

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#0a0c14] font-sans text-white">
      <div
        className="pointer-events-none fixed inset-0 opacity-90"
        style={{ background: 'radial-gradient(ellipse 80% 50% at 50% -20%, rgba(0, 123, 255, 0.18), transparent 55%), radial-gradient(ellipse 60% 40% at 100% 50%, rgba(0, 123, 255, 0.06), transparent 50%), radial-gradient(ellipse 50% 30% at 0% 80%, rgba(99, 102, 241, 0.08), transparent 45%)' }}
      />

      {/* ── HOME ── */}
      {view === 'home' && (
        <div className="relative z-10 mx-auto w-full max-w-2xl px-6 pb-20 pt-14" style={{ animation: 'fadeIn 0.2s ease' }}>
          <header className="mb-10 text-center sm:text-left">
            <h1 className="text-2xl font-bold tracking-tight text-white">Recall</h1>
            <p className="mt-1 text-sm text-[#9ca3af]">Find your PDFs, scans, and photos by what’s inside.</p>
          </header>

          <div className={`${glassPanel} p-8 sm:p-10`}>
            <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#007bff]/15 shadow-[0_0_40px_rgba(0,123,255,0.35)] ring-1 ring-[#007bff]/25">
              {isMobile ? <Upload className="h-8 w-8 text-[#007bff]" strokeWidth={1.75} /> : <FolderOpen className="h-8 w-8 text-[#007bff]" strokeWidth={1.75} />}
            </div>
            <h2 className="text-center text-xl font-bold text-white sm:text-2xl">
              {isMobile ? 'Upload your files' : 'Index your library'}
            </h2>
            <p className="mx-auto mt-2 max-w-md text-center text-sm leading-relaxed text-[#9ca3af]">
              {isMobile
                ? 'Upload images and PDFs to scan. We\'ll extract text so you can search through them instantly.'
                : 'Choose a folder to scan documents and images. We\'ll vectorize content so you can search with text or AI-powered visual queries.'}
            </p>

            <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              {isMobile ? (
                // ── MOBILE: file upload button ──
                <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-[#007bff] px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(0,123,255,0.35)] transition hover:bg-[#0066dd] active:scale-[0.98]">
                  <Upload className="h-4 w-4" />
                  {isIndexing ? 'Uploading...' : indexStatus === 'done' ? 'Upload more' : 'Upload files'}
                  <input type="file" multiple accept="image/*,.pdf" onChange={uploadFiles} className="hidden" />
                </label>
              ) : (
                // ── DESKTOP: folder picker button ──
                <button
                  type="button"
                  onClick={pickFolder}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-[#007bff] px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(0,123,255,0.35)] transition hover:bg-[#0066dd] active:scale-[0.98]"
                >
                  <FolderOpen className="h-4 w-4" />
                  Select folder
                </button>
              )}

              {(folderPath || indexStatus === 'done') && (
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

            {pickerError && <p role="alert" className="mt-4 text-sm text-red-400">{pickerError}</p>}
            {/* desktop: show folder path + index button */}
            {!isMobile && folderPath && (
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
                    {isIndexing ? 'Indexing…' : indexStatus === 'done' ? 'Re-index folder' : 'Index folder'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('search')}
                    className="rounded-full border border-[#007bff]/50 bg-transparent px-5 py-2.5 text-sm font-semibold text-[#5eb0ff] transition hover:bg-[#007bff]/10"
                  >
                    Go to search →
                  </button>
                </div>
                {indexProgress && indexStatus !== 'error' && (
                  <p role="status" className="text-sm text-[#9ca3af]">
                    {indexProgress.processed ?? 0}/{indexProgress.total ?? 0} checked
                    {indexProgress.failed ? ` · ${indexProgress.failed} skipped` : ''}
                    {indexProgress.visual_unavailable ? ' · Visual indexing unavailable; text search still works.' : ''}
                  </p>
                )}
                {indexStatus === 'error' && (
                  <p className="flex items-center gap-2 text-sm text-red-400">
                    <ServerCrash className="h-4 w-4 shrink-0" /> Indexing failed. Check backend logs.
                  </p>
                )}
              </div>
            )}

            {/* mobile: upload status */}
            {isMobile && indexStatus && (
              <div className="mt-6" style={{ animation: 'fadeSlideIn 0.2s ease' }}>
                {indexStatus === 'indexing' && (
                  <p className="text-center text-sm text-[#9ca3af]">Uploading and indexing...</p>
                )}
                {indexStatus === 'done' && (
                  <p className="text-center text-sm text-green-400">✓ Files indexed successfully</p>
                )}
                {indexStatus === 'error' && (
                  <p className="flex items-center justify-center gap-2 text-sm text-red-400">
                    <ServerCrash className="h-4 w-4 shrink-0" /> Upload failed. Check backend.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {[
              { icon: isMobile ? Upload : FolderOpen, title: isMobile ? 'Upload files' : 'Pick folder', desc: isMobile ? 'Upload images and PDFs from your device.' : 'Choose a folder to scan your library.' },
              { icon: Upload, title: 'Index', desc: 'Run OCR + embeddings so search is instant.' },
              { icon: Zap, title: 'Search', desc: 'Find files by text or visual intent.' },
            ].map(({ icon: Icon, title, desc }) => (
              <div key={title} className="rounded-xl border border-white/[0.08] bg-[rgba(16,20,32,0.45)] p-4 backdrop-blur-md">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-[#007bff]/12 ring-1 ring-[#007bff]/20">
                  {createElement(Icon, { className: "h-5 w-5 text-[#007bff]", strokeWidth: 1.75 })}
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
        <div className="relative z-10 mx-auto flex w-full max-w-4xl flex-col px-6 pb-24 pt-10" style={{ minHeight: '100vh', animation: 'fadeIn 0.2s ease' }}>
          <div className="mb-8 flex shrink-0 items-center justify-between gap-4">
            <button type="button" onClick={() => setView('home')} className="text-sm text-[#9ca3af] transition hover:text-white">
              ← Back
            </button>
            {!isMobile && (
              <div className="hidden max-w-[14rem] truncate font-mono text-[10px] text-[#9ca3af]/80 sm:block" title={folderPath}>
                {folderPath}
              </div>
            )}
          </div>

          <div className="mx-auto w-full max-w-2xl shrink-0">
            <form onSubmit={performSearch} className="relative">
              <div className={`rounded-2xl p-[2px] transition-[box-shadow] duration-300 ${isListening || isTranscribing ? 'shadow-[0_0_0_2px_rgba(0,123,255,0.85),0_0_28px_rgba(0,123,255,0.35)]' : ''}`}>
                <div className="relative rounded-2xl">
                  <div className="pointer-events-none absolute left-4 top-1/2 z-1 -translate-y-1/2">
                    <Search className={`h-5 w-5 transition-colors ${isListening || isTranscribing ? 'text-[#007bff]' : 'text-[#9ca3af]'}`} />
                  </div>
                  <input
                    ref={searchInputRef}
                    type="text"
                    autoFocus aria-label="Search indexed files" maxLength={180}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown' && searchResults.length) {
                        event.preventDefault();
                        document.querySelector('[data-search-result]')?.focus();
                      }
                    }}
                    value={searchQuery}
                    onChange={(e) => {
                      if (voiceError) setVoiceError('');
                      const v = e.target.value;
                      if (mediaRecorderRef.current?.state === 'recording') {
                        discardRecordingRef.current = true;
                        try { mediaRecorderRef.current.stop(); } catch { /* Already stopped or unavailable. */ }
                        stopMediaStream();
                        mediaRecorderRef.current = null;
                        setIsListening(false);
                      }
                      if (isListening && activeRecognitionRef.current) {
                        try { activeRecognitionRef.current.stop(); } catch { /* Already stopped or unavailable. */ }
                        setIsListening(false);
                        voiceBaseRef.current = '';
                        voiceFinalRef.current = '';
                      }
                      setSearchQuery(v);
                    }}
                    placeholder={
                      isTranscribing ? 'Transcribing on your machine…'
                        : isListening && voiceInputMode === 'local' ? 'Recording… click mic when done'
                        : isListening ? 'Listening… speak your search'
                        : 'Search your documents, images, and files…'
                    }
                    className={`w-full rounded-2xl border bg-[rgba(16,20,32,0.65)] py-4 pl-12 pr-[3.25rem] text-base text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-xl outline-none transition placeholder:text-[#9ca3af]/70 focus:ring-2 focus:ring-[#007bff]/20 ${isListening || isTranscribing ? 'border-[#007bff]/60 focus:border-[#007bff]' : 'border-white/[0.1] focus:border-[#007bff]/50'}`}
                  />
                  <button
                    type="button"
                    onClick={handleMicClick}
                    aria-label="Voice input"
                    disabled={isTranscribing}
                    className={`absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl border transition disabled:cursor-wait disabled:opacity-60 ${isListening || isTranscribing ? 'voice-mic-active border-[#007bff] bg-[#007bff]/25 text-white shadow-[0_0_20px_rgba(0,123,255,0.55)]' : 'border-white/[0.1] bg-[#12151f] text-[#007bff] hover:border-[#007bff]/30'}`}
                  >
                    <Mic className={`h-5 w-5 ${isListening || isTranscribing ? 'scale-110' : ''}`} />
                  </button>
                </div>
              </div>

              {(isListening || isTranscribing) && (
                <div className="mt-3 flex flex-col gap-2 rounded-xl border border-[#007bff]/35 bg-[#007bff]/10 px-3 py-2.5 text-sm text-[#5eb0ff] backdrop-blur-sm">
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#007bff] opacity-75" />
                      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#007bff]" />
                    </span>
                    <span className="font-medium text-white">
                      {isTranscribing ? 'Transcribing locally' : voiceInputMode === 'local' ? 'Recording' : 'Listening'}
                    </span>
                  </div>
                </div>
              )}

              {voiceError && !isListening && !isTranscribing && (
                <div className="mt-2 space-y-2">
                  <p className="text-sm text-amber-200/90">{voiceError}</p>
                  {voiceInputMode === 'local' && speechSupportedRef.current && (
                    <button type="button" className="text-xs font-medium text-[#5eb0ff] underline" onClick={() => { setVoiceInputMode('browser'); setVoiceError(''); }}>
                      Try browser speech again
                    </button>
                  )}
                </div>
              )}
            </form>

            <div aria-label="Search filters" className="mt-5 inline-flex gap-1 rounded-full border border-white/10 p-1">
              {(isMobile ? ['text'] : ['all', 'text', 'visual']).map((mode) => (
                <button key={mode} type="button" aria-pressed={searchMode === mode}
                  onClick={() => { setSearchMode(mode); if (searchQuery.trim()) performSearch(null, mode); }}
                  className={`rounded-full px-5 py-2 text-sm ${searchMode === mode ? 'bg-[#007bff] text-white' : 'text-[#9ca3af] hover:text-white'}`}>
                  {mode[0].toUpperCase() + mode.slice(1)}
                </button>
              ))}
            </div>
            {searchWarning && <p role="status" className="mt-3 text-sm text-amber-200">{searchWarning}</p>}
          </div>

          {showSearchHero && (
            <div className={`${glassPanel} mx-auto mt-10 w-full max-w-2xl p-8 sm:p-10`} style={{ animation: 'fadeSlideIn 0.25s ease' }}>
              <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-[#007bff]/15 shadow-[0_0_48px_rgba(0,123,255,0.4)] ring-1 ring-[#007bff]/30">
                {searchMode !== 'text' ? <Camera className="h-9 w-9 text-[#007bff]" strokeWidth={1.5} /> : <FileText className="h-9 w-9 text-[#007bff]" strokeWidth={1.5} />}
              </div>
              <h2 className="text-center text-2xl font-bold text-white">
                {searchMode !== 'text' ? 'Ready to scan images' : 'Ready to scan documents'}
              </h2>
              <p className="mx-auto mt-2 max-w-md text-center text-sm leading-relaxed text-[#9ca3af]">
                {searchMode !== 'text'
                  ? 'Use natural language to find files by visual content.'
                  : 'Search inside text and OCR across your files.'}
              </p>
              <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row">
                <button type="button" onClick={() => searchInputRef.current?.focus()} className="inline-flex items-center justify-center gap-2 rounded-full bg-[#007bff] px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(0,123,255,0.35)] transition hover:bg-[#0066dd]">
                  <Camera className="h-4 w-4" /> Start searching
                </button>
                {!isMobile && (
                  <button type="button" onClick={pickFolder} className="inline-flex items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-[#12151f] px-6 py-3 text-sm font-semibold text-white transition hover:border-white/20 hover:bg-[#1a1f2e]">
                    <Upload className="h-4 w-4 text-[#007bff]" /> Choose folder
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="mt-10 min-h-0 flex-1 overflow-y-auto">
            {!showSearchHero && !isSearching && !isListening && !isTranscribing && (searchQuery.trim() || searchResults.length > 0) && (
              <div className="mb-6 flex items-center justify-center">
                <button type="button" onClick={backToSearchMenu} className="inline-flex items-center gap-2 rounded-full border border-white/[0.12] bg-[#12151f] px-5 py-2.5 text-sm font-semibold text-white transition hover:border-white/20 hover:bg-[#1a1f2e]">
                  <Search className="h-4 w-4 text-[#007bff]" /> Back to search menu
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
                {searchResults.map(renderResultCard)}
              </div>
            ) : searchQuery && !isSearching ? (
              <div className="mt-20 text-center font-mono text-sm text-[#9ca3af]/80">No results found.</div>
            ) : null}
          </div>
        </div>
      )}

      {/* ── PREVIEW ── */}
      {selectedResult && (
        <div role="dialog" aria-modal="true" aria-label={selectedResult.filename} className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a0c14]/92 backdrop-blur-md" style={{ animation: 'fadeIn 0.15s ease' }}>
          <button autoFocus aria-label="Close preview" type="button" onClick={() => setSelectedResult(null)} className="absolute right-6 top-6 rounded-lg p-2 text-[#9ca3af] transition hover:bg-white/5 hover:text-white">
            <X className="h-6 w-6" />
          </button>
          <div className="flex h-[80vh] w-full max-w-4xl flex-col px-6">
            <div className="mb-4 self-start break-all rounded-xl border border-[#007bff]/25 bg-[#007bff]/10 px-4 py-2 font-mono text-xs text-[#5eb0ff]">
              {selectedResult.path}
            </div>
            {!isMobile && (
              <div className="mb-3 flex flex-wrap gap-3 text-sm">
                <button type="button" className="underline" onClick={() => openResult(selectedResult)}>Open file</button>
                <button type="button" className="underline" onClick={() => openResult(selectedResult, true)}>Show in folder</button>
              </div>
            )}
            {previewError && <p role="alert" className="mb-2 text-sm text-red-400">{previewError}</p>}
            <div className="flex flex-1 items-center justify-center overflow-hidden rounded-2xl border border-white/[0.1] bg-[#080a12]/90 p-8">
              {isImageFile(selectedResult.filename) ? (
                <img
                  src={`${API_BASE}/file/${selectedResult.id}`}
                  alt={selectedResult.filename}
                  className="max-h-full max-w-full object-contain"
                  onError={(e) => { e.target.style.display = 'none'; setPreviewError('This image is no longer available.'); }}
                />
              ) : isPdfFile(selectedResult.filename) ? (
                <iframe src={`${API_BASE}/file/${selectedResult.id}`} title={selectedResult.filename} className="h-full w-full" />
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
          0%, 100% { box-shadow: 0 0 16px rgba(0,123,255,0.45), 0 0 0 1px rgba(0,123,255,0.4); }
          50% { box-shadow: 0 0 28px rgba(0,123,255,0.75), 0 0 0 1px rgba(0,123,255,0.65); }
        }
        .voice-mic-active { animation: voiceMicPulse 1.1s ease-in-out infinite; }
        *::-webkit-scrollbar { width: 6px; height: 6px; }
        *::-webkit-scrollbar-thumb { background: rgba(0,123,255,0.25); border-radius: 999px; }
      `}</style>
    </div>
  );
}

export default App;