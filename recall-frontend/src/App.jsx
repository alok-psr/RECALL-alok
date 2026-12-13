import { useState, useRef, useEffect } from 'react';
import { Mic, Search, FolderOpen, FileText, FileImage, File, X,
  FolderPlus, RefreshCw, List, LayoutGrid, ArrowDownRight, LockKeyhole, Library, History, Trash2, Tag, Settings2, Plus, Pencil, ArrowRight, ChevronDown, HardDrive } from 'lucide-react';
import './workspace.css';
import './archive.css';
import { readIndexProgress } from './indexProgress.js';
import { addHistory, loadHistory, removeHistory, storeHistory } from './searchHistory.js';
import { Capacitor } from '@capacitor/core';
import { AnimatePresence, MotionConfig, motion as Motion, useIsPresent, useReducedMotion } from 'motion/react';

const desktopApi = document.querySelector('meta[name="recall-api-base"]')?.content;
const API_BASE = desktopApi || 'http://localhost:8000';
const isMobile = Capacitor.isNativePlatform();
const textOnly = isMobile || (desktopApi && document.querySelector('meta[name="recall-visual"]')?.content !== 'true');

const readPreference = (key) => {
  try { return window.localStorage.getItem(key); } catch { return null; }
};
const savePreference = (key, value) => {
  try { window.localStorage.setItem(key, String(value)); } catch { /* Session-only. */ }
};
const limitWidth = (value) => Math.min(57, Math.max(34, value));
const matchLabels = { text: 'Text match', ocr: 'Text match', visual: 'Visual match', both: 'Text + visual' };
const detailFolder = (path, root) => {
  const absolute = path?.replaceAll('\\', '/') || '';
  const cleanRoot = root.replaceAll('\\', '/').replace(/\/$/, '');
  const relative = absolute.startsWith(cleanRoot + '/') ? absolute.slice(cleanRoot.length + 1) : absolute;
  return relative.split('/').slice(0, -1).join(' / ');
};

const quickMotion = { duration: 0.16, ease: [0.22, 1, 0.36, 1] };

function PreviewPanel({ panelRef, reduceMotion, children }) {
  const isPresent = useIsPresent();
  return <Motion.aside ref={panelRef} className="recall-preview" aria-label="File preview"
    inert={!isPresent} aria-hidden={isPresent ? undefined : true}
    initial={reduceMotion ? false : { opacity: 0, x: 12 }}
    animate={{ opacity: 1, x: 0 }}
    exit={reduceMotion ? { transition: { duration: 0 } } : { opacity: 0, x: 8, transition: { duration: 0.14 } }}>
    {children}
  </Motion.aside>;
}

function IndexProgress({ progress, uploading }) {
  const percent = progress?.percent ?? null;
  const count = percent == null ? null : `${progress.processed} of ${progress.total} files checked`;
  const label = uploading ? 'Uploading files…' : progress == null ? 'Finding files…'
    : percent === 100 || progress.total === 0 ? 'Finishing up…' : 'Indexing files';
  return <div className="recall-index-progress">
    <div className="recall-index-label">
      <span>{label}</span>
      {percent != null && <strong>{percent}%</strong>}
    </div>
    <div className="recall-index-track" data-indeterminate={percent == null}
      role="progressbar" aria-label="Indexing progress" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={percent ?? undefined} aria-valuetext={count ? `${percent}% · ${count}` : label}>
      <div className="recall-index-fill" aria-hidden="true"
        style={percent == null ? undefined : { '--index-fill': `${percent}%` }}/>
    </div>
    {count && <small>{count}</small>}
  </div>;
}

function revealPreviewImage(event) {
  event.currentTarget.classList.add('recall-image-ready');
}

function SearchExample({ exampleRef }) {
  return (
    <figure ref={exampleRef} tabIndex={-1} className="archive-example" aria-labelledby="recall-example-label">
      <figcaption id="recall-example-label" className="archive-example-label">
        <span>How search works</span><span><i aria-hidden="true"/>Sample</span>
      </figcaption>
      <div className="archive-example-frame">
        <div className="archive-example-query"><Search size={16} aria-hidden="true"/><strong>electricity</strong><small>1 match</small></div>
        <div className="archive-example-result"><FileText size={16} aria-hidden="true"/><strong>December bill.pdf</strong><small>Text match</small></div>
        <div className="archive-example-canvas">
          <article className="archive-example-document" aria-label="Illustrative bill">
            <span>Monthly statement</span>
            <h2>December bill</h2>
            <div><span>Service: <mark>Electricity</mark></span><strong>₹420.00</strong></div>
            <div><span>Due 18 December 2026</span><span>INR</span></div>
          </article>
        </div>
      </div>
      <p className="archive-example-caption">Search finds the word inside the PDF, not just its filename.</p>
    </figure>
  );
}

const modeLabels = { all: 'All matches', text: 'Text', visual: 'Visual' };

function Highlight({ value, query }) {
  if (!value || !query) return value;
  const words = [...new Set(query.match(/[\p{L}\p{N}]+/gu) || [])].sort((a, b) => b.length - a.length);
  if (!words.length) return value;
  const pieces = value.split(new RegExp(`(${words.join('|')})`, 'giu'));
  return pieces.map((piece, i) => i % 2 ? <mark key={i}>{piece}</mark> : piece);
}

function normalizeFile(row) {
  return {
    id: row.id, path: row.file_path,
    filename: row.title || row.file_path.split(/[\\/]/).pop(),
    matchType: row.match_type, excerpt: row.excerpt,
    categoryId: row.category_id ?? null,
  };
}

function App() {
  const reduceMotion = useReducedMotion();
  const [folderPath, setFolderPath] = useState('');
  const [folderId, setFolderId] = useState(null);
  const [folders, setFolders] = useState([]);
  const [foldersStatus, setFoldersStatus] = useState('loading');
  const [foldersRetry, setFoldersRetry] = useState(0);
  const [pickingFolder, setPickingFolder] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [previewWidth, setPreviewWidth] = useState(() => limitWidth(Number(readPreference('recall.preview-width')) || 44));
  const [resizingPreview, setResizingPreview] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [marked, setMarked] = useState([]);
  const [bulkId, setBulkId] = useState('');
  const [bulkStatus, setBulkStatus] = useState('');
  const workspaceRef = useRef(null);
  const exampleRef = useRef(null);
  const previewPanelRef = useRef(null);
  const recentListRef = useRef(null);
  const openPickerRef = useRef(null);
  const focusSearchOnReturn = useRef(false);
  const [categories, setCategories] = useState([]);
  const [categoryId, setCategoryId] = useState(null);
  const [categoryError, setCategoryError] = useState('');
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [categoryName, setCategoryName] = useState('');
  const [editingCategory, setEditingCategory] = useState(null);
  const [deletingCategory, setDeletingCategory] = useState(null);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [libraryPage, setLibraryPage] = useState(null);
  const [libraryError, setLibraryError] = useState('');
  const [pageLoading, setPageLoading] = useState(false);
  const [screen, setScreen] = useState('library');
  const [history, setHistory] = useState(loadHistory);
  const [historyError, setHistoryError] = useState('');
  const [layout, setLayout] = useState(() => readPreference('recall.layout') === 'grid' ? 'grid' : 'list');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const lastRowRef = useRef(null);
  const resultsRef = useRef(null);

  const [isIndexing, setIsIndexing] = useState(false);
  const [indexStatus, setIndexStatus] = useState('');
  const [indexProgress, setIndexProgress] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState(textOnly ? 'text' : 'all');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchError, setSearchError] = useState('');
  const [searchWarning, setSearchWarning] = useState('');
  const [pickerError, setPickerError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const requestId = useRef(0);
  const pickInProgress = useRef(false);

  const [selectedResult, setSelectedResult] = useState(null);
  const [suggestion, setSuggestion] = useState(null);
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
    const controller = new AbortController();
    fetch(`${API_BASE}/folders`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((available) => {
        if (controller.signal.aborted) return;
        setFolders(available);
        const remembered = available.find((item) => String(item.id) === readPreference('recall.folder')) || available[0];
        if (remembered) {
          setFolderId((current) => current ?? remembered.id);
          setFolderPath((current) => current || remembered.path);
        }
        setFoldersStatus('ready');
      }).catch(() => { if (!controller.signal.aborted) setFoldersStatus('error'); });
    return () => controller.abort();
  }, [foldersRetry]);

  useEffect(() => {
    function focusShortcut(event) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      if (searchInputRef.current) { setSearchFocused(true); searchInputRef.current.focus(); searchInputRef.current.select(); }
      else if (screen !== 'library') { focusSearchOnReturn.current = true; setScreen('library'); }
      else openPickerRef.current?.focus();
    }
    window.addEventListener('keydown', focusShortcut);
    return () => window.removeEventListener('keydown', focusShortcut);
  }, [screen]);

  useEffect(() => {
    if (focusSearchOnReturn.current && screen === 'library') {
      focusSearchOnReturn.current = false;
      (searchInputRef.current || openPickerRef.current)?.focus();
    }
  }, [screen, folderId]);

  useEffect(() => { savePreference('recall.layout', layout); }, [layout]);
  useEffect(() => { savePreference('recall.preview-width', previewWidth); }, [previewWidth]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API_BASE}/categories`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then(setCategories)
      .catch((error) => {
        if (error.name !== 'AbortError') setCategoryError('Could not load your categories.');
      });
    return () => controller.abort();
  }, []);

  const categoryRequest = async (path, method, body) => {
    const response = await fetch(`${API_BASE}${path}`, { method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(typeof error.detail === 'string' ? error.detail : 'Could not save the change. Try again.');
    }
    return response.status === 204 ? null : response.json();
  };

  const saveCategory = async (event) => {
    event.preventDefault();
    const name = categoryName.trim();
    if (!name || categoryBusy) return;
    setCategoryError(''); setCategoryBusy(true);
    try {
      const saved = await categoryRequest(editingCategory ? `/categories/${editingCategory.id}` : '/categories',
        editingCategory ? 'PATCH' : 'POST', {name});
      setCategories((current) => [...current.filter((item) => item.id !== saved.id), saved]
        .sort((a,b) => a.name.localeCompare(b.name)));
      setCategoryName(''); setEditingCategory(null);
    } catch (error) { setCategoryError(error.message); }
    finally { setCategoryBusy(false); }
  };

  const deleteCategory = async (item) => {
    setCategoryError(''); setCategoryBusy(true);
    try {
      await categoryRequest(`/categories/${item.id}`, 'DELETE');
      setCategories((current) => current.filter((row) => row.id !== item.id));
      if (categoryId === item.id) {
        setCategoryId(null); setLibraryPage(null); clearSearch();
      } else {
        setSearchResults((current) => current.map((row) => row.categoryId === item.id
          ? { ...row, categoryId: null } : row));
        setSelectedResult((current) => current?.categoryId === item.id ? { ...current, categoryId: null } : current);
      }
      if (editingCategory?.id === item.id) { setEditingCategory(null); setCategoryName(''); }
      setDeletingCategory(null);
      setLibraryRevision((revision) => revision + 1);
    } catch (error) { setCategoryError(error.message); }
    finally { setCategoryBusy(false); }
  };

  const assignCategory = async (id, file) => {
    setCategoryBusy(true); setPreviewError('');
    try {
      await categoryRequest(`/file/${file.id}/category`, 'POST', { category_id: id });
      const inScope = categoryId == null || (categoryId === 0 ? id == null : categoryId === id);
      setSelectedResult((current) => current?.id === file.id ? (inScope ? { ...current, categoryId: id } : null) : current);
      setSearchResults((current) => current.flatMap((row) => row.id !== file.id ? [row] : inScope ? [{ ...row, categoryId: id }] : []));
      setLibraryRevision((revision) => revision + 1);
    } catch (error) { setPreviewError(error.message); }
    finally { setCategoryBusy(false); }
  };

  const progressBatch = isIndexing ? Math.ceil((indexProgress?.processed ?? 0) / 10) : 0;
  useEffect(() => {
    if (!folderId) return;
    const controller = new AbortController();
    const filter = categoryId == null ? '' : `&category_id=${categoryId}`;
    fetch(`${API_BASE}/library?folder_id=${folderId}${filter}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((data) => {
        setLibraryPage(data); setLibraryError('');
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setLibraryError('Cannot read this folder. Check it is available or choose a different one.');
      });
    return () => controller.abort();
  }, [folderId, indexStatus, categoryId, libraryRevision, progressBatch]);

  const loadMore = async () => {
    if (libraryPage?.next_offset == null || pageLoading) return;
    setPageLoading(true);
    try {
      const filter = categoryId == null ? '' : `&category_id=${categoryId}`;
      const response = await fetch(`${API_BASE}/library?folder_id=${folderId}&offset=${libraryPage.next_offset}${filter}`);
      if (!response.ok) throw new Error();
      const data = await response.json();
      setLibraryPage((current) => current === libraryPage
        ? { ...data, results: [...new Map([...current.results, ...data.results].map((row) => [row.id, row])).values()] }
        : current);
    } catch { setLibraryError('Could not load more files. Try again.'); }
    finally { setPageLoading(false); }
  };

  useEffect(() => {
    if (!selectedResult) return;
    const key = (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented) { setSelectedResult(null); lastRowRef.current?.focus(); }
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
    if (pickInProgress.current) return;
    pickInProgress.current = true;
    setPickingFolder(true); setPickerError('');
    try {
      const res = await fetch(`${API_BASE}/pick_folder`, { method: 'POST' });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (data.folder) {
        try { window.localStorage.setItem('recall.folder', String(data.folder.id)); } catch { /* Session-only. */ }
        requestId.current += 1;
        setFolders((rows) => rows.some((row) => row.id === data.folder.id) ? rows : [...rows,data.folder]);
        setFolderId(data.folder.id);
        setFolderPath(data.folder.path);
        setCategoryId(null); setLibraryPage(null);
        setIndexStatus('');
        setIndexProgress(null);
        setSearchResults([]);
        setSearchQuery(''); setSubmittedQuery(''); setSelectedResult(null);
        setSearchWarning('');
        setSearchError('');
        setIsSearching(false); setScreen('library'); resetSelection();
        focusSearchOnReturn.current = true;
        void indexFolder(data.folder.id);
      }
    } catch {
      setPickerError('Could not open the folder picker. Try again.');
    } finally {
      pickInProgress.current = false;
      setPickingFolder(false);
    }
  };

  // ───── INDEX FOLDER (desktop) ─────
  const indexFolder = async (targetId = folderId) => {
    if (!targetId) return;
    setIsIndexing(true); setIndexStatus('indexing'); setIndexProgress(null);
    try {
      const res = await fetch(`${API_BASE}/index_files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_id: targetId }),
      });
      if (!res.ok) throw new Error();
      const submitted = await res.json();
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
    setIsIndexing(true); setIndexStatus('indexing'); setIndexProgress(null);
    try {
      const formData = new FormData();
      for (const file of files) formData.append('files', file);
      const res = await fetch(`${API_BASE}/upload`, { method: 'POST', body: formData });
      if (!res.ok) throw new Error();
      setIndexStatus('done');
      const data = await res.json();
      setFolderId(data.folder.id);
      setFolderPath(data.folder.path);
      setLibraryPage(null);
    } catch { setIndexStatus('error'); }
    finally { setIsIndexing(false); }
  };

  // ───── SEARCH ─────
  const performSearch = async (e, mode = searchMode, value = searchQuery, targetFolder = folderId, targetCategory = categoryId) => {
    if (e) e.preventDefault();
    const query = value.trim();
    if (!query || !targetFolder) return;
    const current = ++requestId.current;
    resetSelection();
    setIsSearching(true); setSearchError(''); setSearchWarning(''); setSearchResults([]);
    setSubmittedQuery(query); setSelectedResult(null);
    try {
      const params = new URLSearchParams({ q: query, folder_id: targetFolder, mode });
      if (targetCategory != null) params.set('category_id',targetCategory);
      const res = await fetch(`${API_BASE}/search?${params}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (current !== requestId.current) return;
      if (data.visual_unavailable && mode !== 'text') setSearchWarning(
        mode === 'visual' ? 'No visual index yet. Re-index this folder or use Text.' : 'Text matches only',
      );
      setHistory((entries) => addHistory(entries, { query, mode, folderId: targetFolder, categoryId: targetCategory }));
      setSearchResults(data.results.map(normalizeFile));
    } catch { if (current === requestId.current) setSearchError('Search failed. Check that Recall is running and the folder is available.'); }
    finally { if (current === requestId.current) setIsSearching(false); }
  };

  useEffect(() => { storeHistory(history); }, [history]);

  const runFromHistory = async (entry) => {
    setHistoryError('');
    try {
      const response = await fetch(`${API_BASE}/folders`);
      if (!response.ok) throw new Error();
      const target = (await response.json()).find((folder) => folder.id === entry.folderId);
      if (!target) throw new Error();
      if (entry.categoryId > 0 && !categories.some((item) => item.id === entry.categoryId)) {
        setHistoryError('That category no longer exists. Search from All files instead.'); return;
      }
      if (target.id !== folderId) {
        savePreference('recall.folder', target.id);
        setIndexStatus(''); setIndexProgress(null);
      }
      if (target.id !== folderId || entry.categoryId !== categoryId) setLibraryPage(null);
      setSearchFocused(false);
      setFolderId(target.id); setFolderPath(target.path); setCategoryId(entry.categoryId); setScreen('library');
      const mode = textOnly ? 'text' : entry.mode;
      setSearchQuery(entry.query); setSearchMode(mode);
      await performSearch(null, mode, entry.query, target.id, entry.categoryId);
    } catch {
      setHistoryError('That search folder is unavailable. Choose a folder to start a new search.');
    }
  };

  const previewId = selectedResult?.id;
  const previewCategory = selectedResult?.categoryId;
  useEffect(() => {
    if (!previewId || previewCategory != null) return;
    const controller = new AbortController();
    fetch(`${API_BASE}/file/${previewId}/category-suggestion`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted) setSuggestion({ id: previewId, category: data?.category }); })
      .catch(() => {});
    return () => controller.abort();
  }, [previewId, previewCategory, categories]);

  const clearSearch = () => {
    requestId.current += 1;
    resetSelection();
    setSearchQuery(''); setSubmittedQuery(''); setSearchResults([]); setSearchError('');
    setSearchWarning(''); setSelectedResult(null); setIsSearching(false);
    searchInputRef.current?.focus();
  };

  const closePreview = () => {
    setSelectedResult(null); lastRowRef.current?.focus();
  };

  const resetSelection = () => { setSelectMode(false); setMarked([]); setBulkStatus(''); };
  const toggleMarked = (id) => {
    if (categoryBusy) return;
    setMarked((items) => items.includes(id) ? items.filter((item) => item !== id) : [...items, id]);
  };
  const bulkAssign = async (event) => {
    event.preventDefault();
    if (!marked.length || categoryBusy) return;
    const id = bulkId ? Number(bulkId) : null;
    setCategoryBusy(true); setBulkStatus('');
    const done = [];
    try {
      for (let i = 0; i < marked.length; i += 6) {
        const results = await Promise.allSettled(marked.slice(i, i + 6).map(async (fileId) => {
          await categoryRequest(`/file/${fileId}/category`, 'POST', { category_id: id });
          return fileId;
        }));
        for (const result of results) if (result.status === 'fulfilled') done.push(result.value);
      }
      const changed = new Set(done);
      const inScope = categoryId == null || (categoryId === 0 ? id == null : categoryId === id);
      setSearchResults((rows) => rows.flatMap((row) => !changed.has(row.id) ? [row] : inScope ? [{ ...row, categoryId: id }] : []));
      setLibraryRevision((revision) => revision + 1);
      setMarked((items) => items.filter((fileId) => !changed.has(fileId)));
      setBulkStatus(done.length === marked.length ? `Updated ${done.length} ${done.length === 1 ? 'file' : 'files'}.`
        : `Updated ${done.length} of ${marked.length} files. Retry the remaining selection.`);
    } finally { setCategoryBusy(false); }
  };
  const setWidthFromPointer = (event) => {
    const rect = workspaceRef.current?.getBoundingClientRect();
    if (rect?.width) {
      const { paddingLeft, paddingRight } = getComputedStyle(workspaceRef.current);
      const end = Number.parseFloat(paddingRight);
      const width = rect.width - end - Number.parseFloat(paddingLeft);
      setPreviewWidth(limitWidth((rect.right - end - event.clientX - 8) / width * 100));
    }
  };
  const chooseResult = (result, event) => {
    if (selectMode) { toggleMarked(result.id); return; }
    lastRowRef.current = event.currentTarget;
    setPreviewError('');
    setSelectedResult(result);
    if (event.type === 'click' && event.detail > 0 && window.matchMedia('(max-width: 920px)').matches) {
      requestAnimationFrame(() => previewPanelRef.current?.scrollIntoView({
        block: 'nearest', behavior: reduceMotion ? 'instant' : 'smooth',
      }));
    }
  };

  const moveSelection = (event, i) => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const rows = resultsRef.current?.querySelectorAll('[data-result]');
    const index = i + (event.key === 'ArrowDown' ? 1 : -1);
    if (index < 0) searchInputRef.current?.focus();
    else if (rows?.[index]) {
      rows[index].focus();
      if (selectedResult && !selectMode) rows[index].click();
    }
  };

  const ext = (name) => name.split('.').pop().toLowerCase();
  const isImage = (name) => /^(png|jpe?g|webp|bmp|tiff?)$/.test(ext(name));
  const FileGlyph = ({name}) => isImage(name) ? <FileImage size={18}/> : ext(name) === 'pdf' ? <FileText size={18}/> : <File size={18}/>;
  const folderName = folderPath.split(/[\\/]/).filter(Boolean).at(-1) || folderPath;
  const categoryLabel = categoryId === 0 ? 'Uncategorized' : categories.find((item) => item.id === categoryId)?.name || 'All files';
  const chooseCategory = (id) => {
    resetSelection();
    setScreen('library');
    if (id !== categoryId) setLibraryPage(null);
    setCategoryId(id); setSelectedResult(null); setLibraryError('');
    if (screen === 'library' && submittedQuery && searchQuery.trim()) performSearch(null, searchMode, searchQuery, folderId, id);
    else clearSearch();
  };
  const activeResults = submittedQuery ? searchResults : (libraryPage?.results || []).map(normalizeFile);
  const scopeLabel = [folderName, categoryId == null ? '' : categoryLabel].filter(Boolean).join(' / ');
  const isWelcome = screen === 'library' && !folderId;
  const keyboardHint = /mac/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  const recentInScope = history.filter((entry) => entry.folderId === folderId).slice(0,4);
  const recentVisible = searchFocused && !searchQuery && recentInScope.length > 0;
  const chooseLayout = (view) => setLayout(view);
  const switchFolder = (event) => {
    const folder = folders.find((item) => String(item.id) === event.target.value);
    if (!folder || folder.id === folderId) return;
    savePreference('recall.folder', folder.id);
    requestId.current += 1;
    resetSelection();
    setFolderId(folder.id); setFolderPath(folder.path); setCategoryId(null); setLibraryPage(null);
    setLibraryError(''); setIndexProgress(null); setIndexStatus(''); setScreen('library');
    setSelectedResult(null); setPreviewError('');
    if (submittedQuery && searchQuery.trim()) void performSearch(null, searchMode, searchQuery, folder.id, null);
    else {
      setSubmittedQuery(''); setSearchError(''); setSearchWarning(''); setSearchResults([]); setIsSearching(false);
    }
    searchInputRef.current?.focus();
  };
  const moveRecentFocus = (event) => {
    if (!recentVisible || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const links = Array.from(recentListRef.current?.querySelectorAll('button') || []);
    if (!links.length) return;
    event.preventDefault();
    const index = links.indexOf(document.activeElement);
    const next = index < 0 ? (event.key === 'ArrowUp' ? links.length - 1 : 0)
      : index + (event.key === 'ArrowDown' ? 1 : -1);
    (links[next] || searchInputRef.current)?.focus();
  };

  const indexRun = readIndexProgress(indexProgress);
  const skipped = indexProgress?.failed;
  const finishedIndex = indexRun
    ? `${indexRun.total ? `Checked ${indexRun.processed} of ${indexRun.total} files` : 'No supported files found'}${skipped ? ` · ${skipped} skipped` : ''}`
    : 'Index up to date';

  return (
    <MotionConfig reducedMotion="user" transition={quickMotion}>
    <div className={`recall-shell recall-archive ${reduceMotion ? '' : 'recall-motion'}`}>
      <aside className="recall-sidebar" aria-label="Library navigation">
        <div className="recall-brand"><div className="recall-logo" aria-hidden="true"><span/><span/><span/></div><strong>Recall</strong></div>
        <p className="recall-label">Workspace</p>
        <button type="button" className={`recall-nav ${screen === 'library' && categoryId == null ? 'active' : ''}`} aria-current={screen === 'library' && categoryId == null ? 'page' : undefined} onClick={() => chooseCategory(null)}><Library size={17}/> All files</button>
        <button type="button" className={`recall-nav ${screen === 'history' ? 'active' : ''}`} aria-current={screen === 'history' ? 'page' : undefined} onClick={() => { setHistoryError(''); setScreen('history'); }}><History size={17}/> Search history</button>
        <div className="recall-category-nav">
          <div className="recall-category-heading"><span className="recall-label">Categories</span>
            <button type="button" className="recall-icon-button" aria-label="Manage categories" title="Manage categories" onClick={() => setScreen('categories')}><Settings2 size={15}/></button>
          </div>
          {[...categories,{id:0,name:'Uncategorized'}].map((item) => <button type="button" key={item.id}
            className={`recall-nav ${screen === 'library' && categoryId === item.id ? 'active' : ''}`}
            aria-current={screen === 'library' && categoryId === item.id ? 'page' : undefined}
            onClick={() => chooseCategory(item.id)}><span aria-hidden="true" className="archive-category-mark"/><span>{item.name}</span></button>)}
        </div>
        <div className="recall-sidebar-foot"><LockKeyhole size={15}/> Files stay on this device</div>
      </aside>

      <main className="recall-main">
        <header className="recall-top">
          <div className="recall-folder-title">
            <HardDrive size={15}/><span>Local library</span>
            {(folderId || isWelcome) && <span className="archive-top-divider" aria-hidden="true">/</span>}
            {(folderId || isWelcome) && <span className="archive-top-name" title={folderPath || undefined}>{isWelcome ? 'Setup' : folderName}</span>}
          </div>
          <div className="recall-actions">
            {isIndexing ? <IndexProgress progress={indexRun} uploading={isMobile}/>
              : folderId && !isMobile && <button type="button" className="recall-button" onClick={() => indexFolder()}><RefreshCw size={15}/> Re-index</button>}
            {isMobile
              ? <label className="recall-button"><FolderPlus size={15}/> Upload<input className="sr-only" type="file" multiple accept="image/*,.pdf" onChange={uploadFiles}/></label>
              : folderId && <button type="button" className="recall-button" onClick={pickFolder} disabled={isIndexing || pickingFolder || categoryBusy}><FolderPlus size={15}/> Add folder</button>}
          </div>
        </header>

        {pickerError && <div role="alert" className="recall-banner">{pickerError}</div>}
        {screen === 'categories' ? (
          <section className="recall-history recall-screen-enter" aria-label="Manage categories">
            <header className="recall-results-header"><div><h1>Categories</h1><p>Organize Recall’s index without moving or renaming files on disk.</p></div></header>
            <form className="recall-category-form" onSubmit={saveCategory}>
              <label>{editingCategory ? 'Rename category' : 'New category'}
                <input value={categoryName} maxLength={60} onChange={(event) => setCategoryName(event.target.value)} placeholder="e.g. College"/>
              </label>
              <button type="submit" className="recall-button primary" disabled={categoryBusy || !categoryName.trim()}>
                {editingCategory ? <Pencil size={15}/> : <Plus size={15}/>} {editingCategory ? 'Save name' : 'Add category'}
              </button>
              {editingCategory && <button type="button" className="recall-button" onClick={() => { setEditingCategory(null); setCategoryName(''); }}>Cancel</button>}
            </form>
            {categoryError && <p role="alert" className="recall-banner">{categoryError}</p>}
            <ul className="recall-category-list">
              {categories.map((item) => <li key={item.id}>
                <div className="recall-category-name"><Tag size={16}/><span>{item.name}</span></div>
                {deletingCategory?.id === item.id ? <div className="recall-category-actions">
                  <span className="recall-muted">Files will become uncategorized.</span>
                  <button type="button" className="recall-button danger" onClick={() => deleteCategory(item)} disabled={categoryBusy}>Remove category</button>
                  <button type="button" className="recall-button" onClick={() => setDeletingCategory(null)}>Cancel</button>
                </div> : <div className="recall-category-actions">
                  <button type="button" className="recall-icon-button" aria-label={`Rename ${item.name}`} onClick={() => { setCategoryError(''); setEditingCategory(item); setCategoryName(item.name); }}><Pencil size={15}/></button>
                  <button type="button" className="recall-icon-button" aria-label={`Delete ${item.name}`} onClick={() => setDeletingCategory(item)}><Trash2 size={15}/></button>
                </div>}
              </li>)}
            </ul>
          </section>
        ) : screen === 'history' ? (
          <section className="recall-history recall-screen-enter" aria-label="Search history">
            <header className="recall-results-header">
              <div><h1>Search history</h1><p>Your last 20 searches, stored on this device.</p></div>
              {history.length > 0 && <button type="button" className="recall-button" onClick={() => setHistory([])}><Trash2 size={15}/> Clear history</button>}
            </header>
            {historyError && <p className="recall-banner" role="alert">{historyError}</p>}
            {history.length ? <ul className="recall-history-list">
              {history.map((entry) => <li key={JSON.stringify([entry.query, entry.mode, entry.folderId, entry.categoryId])}>
                <button type="button" className="recall-history-link" onClick={() => runFromHistory(entry)}>
                  <History size={16}/><span><strong>{entry.query}</strong><small>{modeLabels[entry.mode]} · {new Date(entry.time).toLocaleString()}</small></span>
                </button>
                <button type="button" className="recall-icon-button" aria-label={`Remove ${entry.query} from history`} onClick={() => setHistory((entries) => removeHistory(entries, entry))}><X size={16}/></button>
              </li>)}
            </ul> : <div className="recall-empty compact"><History size={23}/><h2>No recent searches</h2><p>Successful searches will appear here.</p></div>}
          </section>
        ) : !folderId ? (
          <section className="archive-welcome recall-screen-enter" aria-labelledby="recall-welcome-title">
            <div className="archive-welcome-copy">
              <span className="archive-eyebrow"><span/> First launch</span>
              <h1 id="recall-welcome-title">Start with a folder.</h1>
              <p>Find PDFs, scans, and photos by the words inside them. Recall only indexes folders you choose.</p>
              <div className="archive-welcome-actions">
                {foldersStatus === 'loading' ? <span role="status">Opening your library…</span>
                  : foldersStatus === 'error' ? <><span role="alert">Couldn’t connect to Recall’s local library.</span>
                    <button className="recall-button" type="button" onClick={() => { setFoldersStatus('loading'); setFoldersRetry((current) => current + 1); }}>Try again</button></>
                  : !isMobile && <button ref={openPickerRef} type="button" className="recall-button primary archive-start" disabled={pickingFolder} onClick={pickFolder}>
                    <FolderPlus size={17}/> {pickingFolder ? 'Opening picker…' : 'Choose a folder'}
                  </button>}
                <button type="button" className="archive-example-link" onClick={() => {
                  exampleRef.current?.focus({ preventScroll: true });
                  exampleRef.current?.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'instant' : 'smooth' });
                }}>View sample search <ArrowRight size={14}/></button>
              </div>
              <div className="archive-privacy"><LockKeyhole size={13}/> No account or upload needed.</div>
            </div>
            <SearchExample exampleRef={exampleRef}/>
          </section>
        ) : (
          <>
            <section className="recall-search-section" aria-label="Search library">
              <div className="recall-search-anchor"
                onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchFocused(false); }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && recentVisible) {
                    event.preventDefault(); searchInputRef.current?.focus(); setSearchFocused(false);
                  } else moveRecentFocus(event);
                }}>
              <form className="recall-search" onSubmit={performSearch}>
                <Search size={21} className="archive-search-icon"/>
                <input type="search" ref={searchInputRef} aria-label="Search indexed files" maxLength={180} value={searchQuery} onFocus={() => setSearchFocused(true)}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown' && !recentVisible) {
                      event.preventDefault(); resultsRef.current?.querySelector('[data-result]')?.focus();
                    }
                  }} placeholder={textOnly ? 'Search by filename or words inside' : 'Search by filename, words inside, or what’s pictured'}/>
                {!searchQuery && !isMobile && <kbd className="recall-search-shortcut" title="Focus search">{keyboardHint}</kbd>}
                <div className="archive-search-scope">
                  <Motion.span key={`${folderId}/${categoryId}`} className="archive-scope-text"
                    initial={reduceMotion ? false : { opacity: 0.5 }}
                    animate={{ opacity: 1 }}>
                    <FolderOpen size={15}/><span title={scopeLabel}>{scopeLabel || 'Indexed folder'}</span>
                    {folders.length > 1 && <ChevronDown size={13}/>}
                  </Motion.span>
                  {folders.length > 1 && <select className="archive-scope-select" aria-label="Indexed folder" value={folderId} onFocus={() => setSearchFocused(false)}
                    onChange={switchFolder} disabled={isIndexing || categoryBusy}>
                    {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.path}</option>)}
                  </select>}
                </div>
                {searchQuery && <button type="button" className="recall-icon-button" title="Clear search" aria-label="Clear search" onClick={clearSearch}><X size={16}/></button>}
                {!desktopApi && <button type="button" className={`recall-icon-button ${isListening ? 'on' : ''}`} title="Voice input" aria-label="Voice input" aria-pressed={isListening} onClick={handleMicClick} disabled={isTranscribing}><Mic size={16}/></button>}
                <button type="submit" className="recall-button primary" disabled={!searchQuery.trim()}>Search <kbd>↵</kbd></button>
              </form>
              <AnimatePresence>
              {recentVisible && <Motion.div ref={recentListRef} className="recall-quick-history" aria-label="Recent searches"
                initial={reduceMotion ? false : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduceMotion ? undefined : { opacity: 0, transition: { duration: 0.09 } }}>
                <span className="recall-label">Recent in this folder</span>
                {recentInScope.map((entry) => <button type="button" key={JSON.stringify([entry.query, entry.mode, entry.categoryId])}
                  className="recall-history-link" onClick={() => runFromHistory(entry)}><History size={15}/><span>{entry.query}</span></button>)}
              </Motion.div>}
              </AnimatePresence>
              </div>
              <div className="recall-search-meta">
                {textOnly ? <span className="archive-mode-note"><span/> Filename &amp; text search</span>
                : <div className="recall-segmented" aria-label="Search mode">
                  {(textOnly ? ['text'] : ['all','text','visual']).map((mode) =>
                    <button key={mode} type="button" aria-pressed={searchMode === mode} onClick={() => {
                      setSearchMode(mode);
                      if (submittedQuery && searchQuery.trim()) performSearch(null, mode);
                    }}>{modeLabels[mode]}</button>)}
                </div>}
                {searchWarning && <span className="recall-muted" role="status">{searchWarning}</span>}
              </div>
              {voiceError && <p className="recall-muted" role="status">{voiceError}</p>}
              {(isListening || isTranscribing) && <p className="recall-muted" role="status">{isTranscribing ? 'Transcribing…' : 'Listening…'}</p>}
            </section>

            <div ref={workspaceRef} style={{ '--preview-width': `${previewWidth}%` }} className={`recall-content ${selectedResult ? 'with-preview' : ''} ${resizingPreview ? 'resizing-preview' : ''}`}>
              <section className="recall-results" aria-label="Files">
                <header className="recall-results-header">
                  <div><h1>{submittedQuery ? (categoryId == null ? 'Search results' : `Search in ${categoryLabel}`) : categoryLabel}</h1>
                    <p>{submittedQuery ? (isSearching ? 'Searching…' : `${activeResults.length} ${activeResults.length === 1 ? 'match' : 'matches'}`) : libraryPage ? `${libraryPage.total} ${libraryPage.total === 1 ? 'file' : 'files'}` : folderName}</p>
                  </div>
                  <div className="recall-result-controls">
                  <button type="button" className="recall-button" aria-pressed={selectMode} disabled={categoryBusy || (!selectMode && !activeResults.length)}
                    onClick={() => { if (selectMode) resetSelection(); else { setSelectMode(true); setBulkId(''); setSelectedResult(null); } }}>{selectMode ? 'Done selecting' : 'Select files'}</button>
                  <div className="recall-segmented icon-segmented" aria-label="Result layout" data-layout={layout}>
                    <button type="button" aria-label="List view" aria-pressed={layout === 'list'} onClick={() => chooseLayout('list')}><List size={17}/></button>
                    <button type="button" aria-label="Grid view" aria-pressed={layout === 'grid'} onClick={() => chooseLayout('grid')}><LayoutGrid size={16}/></button>
                  </div>
                  </div>
                </header>
                {selectMode && <form className="recall-bulk" onSubmit={bulkAssign}>
                  <strong>{marked.length} selected</strong>
                  <select className="recall-select" aria-label="Category for selected files" value={bulkId} disabled={categoryBusy}
                    onChange={(event) => setBulkId(event.target.value)}>
                    <option value="">Uncategorized</option>
                    {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                  <button className="recall-button primary" disabled={!marked.length || categoryBusy}>{categoryBusy ? 'Applying…' : 'Apply category'}</button>
                  {bulkStatus && <small role="status">{bulkStatus}</small>}
                </form>}
                {libraryError && !submittedQuery && <p className="recall-banner" role="alert">{libraryError}</p>}
                {searchError ? <div className="recall-empty compact" role="alert"><h2>Search couldn’t finish</h2><p>{searchError}</p><button className="recall-button" onClick={performSearch}>Try again</button></div>
                  : isSearching || (!submittedQuery && !libraryPage && !libraryError) ? <div className="recall-empty compact" role="status">{isSearching ? 'Searching your library…' : 'Loading your files…'}</div>
                  : activeResults.length ? (
                    <>
                    {layout === 'list' && <div className="archive-result-columns" aria-hidden="true">
                      <span>Name</span>{(submittedQuery || selectMode) && <span>{selectMode ? 'Selected' : 'Match'}</span>}
                    </div>}
                    <div ref={resultsRef} className={`recall-file-list ${layout === 'grid' ? 'grid-mode' : ''}`}>
                      {activeResults.map((result,i) => (
                        <button type="button" key={result.id} data-result tabIndex={0}
                          aria-pressed={selectMode ? marked.includes(result.id) : selectedResult?.id === result.id} className="recall-file-row"
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && !isMobile && !selectMode) {
                              event.preventDefault(); chooseResult(result,event); void openResult(result);
                            } else moveSelection(event,i);
                          }} onDoubleClick={() => { if (!isMobile && !selectMode) void openResult(result); }}
                          onClick={(event) => chooseResult(result,event)}>
                          <div className="recall-thumbnail">
                            {isImage(result.filename) && (layout === 'grid' || ['visual','both'].includes(result.matchType?.toLowerCase()))
                              ? <img loading="lazy" alt="" src={`${API_BASE}/file/${result.id}`}/>
                              : <FileGlyph name={result.filename}/>}
                          </div>
                          <div className="recall-file-copy">
                            <span className="recall-file-name" title={result.filename}>{result.filename}</span>
                            <span className="recall-file-location">{[detailFolder(result.path, folderPath) || folderName, categories.find((item) => item.id === result.categoryId)?.name].filter(Boolean).join(' · ')}</span>
                            {result.excerpt && <span className="recall-excerpt"><Highlight value={result.excerpt} query={submittedQuery}/></span>}
                          </div>
                          {selectMode ? <span className="recall-file-check" aria-hidden="true">{marked.includes(result.id) ? '✓' : ''}</span>
                            : result.matchType && <span className="recall-file-kind" data-match={result.matchType.toLowerCase()}>{matchLabels[result.matchType.toLowerCase()] || result.matchType}</span>}
                        </button>
                      ))}
                    </div>
                    </>
                  ) : <div className="recall-empty compact">
                    <div className="recall-empty-icon"><Search size={23}/></div>
                    <h2>{submittedQuery ? 'No matches' : categoryId == null ? (isIndexing ? 'Getting your files ready' : 'No indexed files yet') : 'No files in this category'}</h2>
                    <p>{submittedQuery ? 'Try fewer words, switch search mode, or re-index after adding files.' : categoryId == null ? (isIndexing ? 'You can search as files become ready.' : 'Choose a folder with PDFs or images, or re-index this folder.') : 'Find a file in All files and assign a category in its preview.'}</p>
                  </div>}
                {!submittedQuery && libraryPage?.next_offset != null && <div className="recall-pagination">
                  <button type="button" className="recall-button" disabled={pageLoading} onClick={loadMore}>{pageLoading ? 'Loading…' : 'Load more files'}</button>
                </div>}
              </section>
              {selectedResult && <div className="recall-preview-grip" tabIndex={0} role="separator" aria-label="Resize file preview"
                aria-orientation="vertical" aria-valuemin={34} aria-valuemax={57} aria-valuenow={Math.round(previewWidth)}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setResizingPreview(true); setWidthFromPointer(event);
                }}
                onLostPointerCapture={() => setResizingPreview(false)}
                onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) setWidthFromPointer(event); }}
                onKeyDown={(event) => {
                  const widths = { ArrowLeft: previewWidth + 2, ArrowRight: previewWidth - 2, Home: 34, End: 57 };
                  if (!(event.key in widths)) return;
                  event.preventDefault(); setPreviewWidth(limitWidth(widths[event.key]));
                }}/>}
              <AnimatePresence>
              {selectedResult && <PreviewPanel key="file-preview" panelRef={previewPanelRef} reduceMotion={reduceMotion}>
                <div className="recall-preview-top">
                  <div><span className="recall-label">Preview · {ext(selectedResult.filename).toUpperCase()}</span><h2 title={selectedResult.filename}>{selectedResult.filename}</h2></div>
                  <button className="recall-icon-button" type="button" aria-label="Close preview" onClick={closePreview}><X size={17}/></button>
                </div>
                {!isMobile && <div className="recall-preview-actions">
                  <button className="recall-button primary" onClick={() => openResult(selectedResult)}><ArrowDownRight size={15}/> Open file</button>
                  <button className="recall-button" onClick={() => openResult(selectedResult,true)}><FolderOpen size={14}/> Show in folder</button>
                </div>}
                <div className="archive-preview-scroll">
                <Motion.div key={selectedResult.id} className="recall-preview-body"
                  initial={reduceMotion ? false : { opacity: 0.65, y: 4 }} animate={{ opacity: 1, y: 0 }}>
                  {isImage(selectedResult.filename) ? <img src={`${API_BASE}/file/${selectedResult.id}`} alt={selectedResult.filename} onLoad={revealPreviewImage} onError={() => setPreviewError('Image preview is unavailable.')}/>
                    : ext(selectedResult.filename) === 'pdf' ? (desktopApi
                      ? <figure className="recall-pdf-first"><img src={`${API_BASE}/file/${selectedResult.id}/preview-page`} alt={`Page 1 of ${selectedResult.filename}`} onLoad={revealPreviewImage} onError={() => setPreviewError('PDF preview unavailable. You can still open the original.')}/>
                        <figcaption>Page 1 · Open the file to view all pages</figcaption></figure>
                      : <iframe title={selectedResult.filename} src={`${API_BASE}/file/${selectedResult.id}`}/>)
                    : <p className="recall-muted">Preview unavailable for this file type.</p>}
                </Motion.div>
                {previewError && <p role="alert" className="recall-banner">{previewError}</p>}
                <div className="recall-preview-category">
                  <label htmlFor="recall-file-category">Category</label>
                  <select id="recall-file-category" className="recall-select" value={selectedResult.categoryId ?? ''}
                    disabled={categoryBusy} onChange={(event) => assignCategory(event.target.value ? Number(event.target.value) : null, selectedResult)}>
                    <option value="">Uncategorized</option>
                    {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </div>
                {selectedResult.categoryId == null && suggestion?.id === selectedResult.id && suggestion.category &&
                  <div className="recall-preview-category recall-category-suggestion">
                    <span>Suggested from local file text</span>
                    <button type="button" className="recall-button" disabled={categoryBusy}
                      onClick={() => assignCategory(suggestion.category.id, selectedResult)}>
                      Apply {suggestion.category.name}
                    </button>
                  </div>}
                <div className="archive-preview-path"><small className="recall-preview-path" title={selectedResult.path}>Folder: {detailFolder(selectedResult.path, folderPath) || folderName}</small></div>
                </div>
              </PreviewPanel>}
              </AnimatePresence>
            </div>
            <footer className="recall-status" aria-label="Library status">
              <span role="status">{indexStatus === 'error' ? 'Indexing failed. Check that the folder is available.' : isIndexing
                ? 'Indexing in the background…'
                : indexStatus === 'done' ? finishedIndex
                : libraryPage ? `${libraryPage.total} ${libraryPage.total === 1 ? 'file' : 'files'} in this view` : 'Local library'}</span>
              {indexStatus === 'done' && indexProgress?.visual_unavailable &&
                <span role="status">Visual search couldn’t start. Text search is available. Check the model setup before re-indexing.</span>}
              {indexStatus === 'done' && indexProgress?.failures?.length > 0 &&
                <details className="recall-index-failures">
                  <summary>View skipped files</summary>
                  <ul>{indexProgress.failures.map(({ name, reason }, index) =>
                    <li key={index}><strong>{name}</strong><span>{reason}</span></li>)}</ul>
                  {indexProgress.failed > indexProgress.failures.length && <span>Showing the first {indexProgress.failures.length} issues.</span>}
                </details>}
              {indexStatus === 'error' && !isMobile && <button type="button" className="recall-button" onClick={() => indexFolder()}>Retry indexing</button>}
              <small><LockKeyhole size={12}/> On this device</small>
            </footer>
          </>
        )}
      </main>
    </div>
    </MotionConfig>
  );
}

export default App;
