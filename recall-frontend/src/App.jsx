import { useState, useRef, useEffect } from 'react';
import { Mic, Search, FolderOpen, FileText, FileImage, File, X,
  FolderPlus, RefreshCw, List, LayoutGrid, ArrowDownRight, LockKeyhole, Library, History, Trash2, Tag, Settings2, Plus, Pencil } from 'lucide-react';
import './workspace.css';
import { addHistory, loadHistory, removeHistory, storeHistory } from './searchHistory.js';
import { Capacitor } from '@capacitor/core';

const API_BASE = 'http://localhost:8000';
const isMobile = Capacitor.isNativePlatform();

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
  const [folderPath, setFolderPath] = useState('');
  const [folderId, setFolderId] = useState(null);
  const [folders, setFolders] = useState([]);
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
  const [layout, setLayout] = useState('list');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const lastRowRef = useRef(null);
  const resultsRef = useRef(null);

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
    let id;
    try { id = window.localStorage.getItem('recall.folder'); } catch { /* Session-only. */ }
    fetch(`${API_BASE}/folders`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : []))
      .then((available) => {
        setFolders(available);
        const remembered = available.find((item) => String(item.id) === id);
        if (remembered) {
          setFolderId((current) => current ?? remembered.id);
          setFolderPath((current) => current || remembered.path);
        }
      }).catch(() => {});
    return () => controller.abort();
  }, []);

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
  }, [folderId, indexStatus, categoryId, libraryRevision]);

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
      if (event.key === 'Escape') { setSelectedResult(null); lastRowRef.current?.focus(); }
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
        setIsSearching(false);
        await indexFolder(data.folder.id);
      }
    } catch {
      setPickerError('Could not open the desktop folder picker. Check that Recall is running.');
    }
  };

  // ───── INDEX FOLDER (desktop) ─────
  const indexFolder = async (targetId = folderId) => {
    if (!targetId) return;
    setIsIndexing(true); setIndexStatus('indexing');
    try {
      const res = await fetch(`${API_BASE}/index_files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_id: targetId }),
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
      if (target.id !== folderId || entry.categoryId !== categoryId) setLibraryPage(null);
      setFolderId(target.id); setFolderPath(target.path); setCategoryId(entry.categoryId); setScreen('library');
      setSearchQuery(entry.query); setSearchMode(entry.mode);
      await performSearch(null, entry.mode, entry.query, target.id, entry.categoryId);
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
    setSearchQuery(''); setSubmittedQuery(''); setSearchResults([]); setSearchError('');
    setSearchWarning(''); setSelectedResult(null); setIsSearching(false);
    searchInputRef.current?.focus();
  };

  const closePreview = () => {
    setSelectedResult(null); lastRowRef.current?.focus();
  };

  const chooseResult = (result, event) => {
    lastRowRef.current = event.currentTarget;
    setPreviewError('');
    setSelectedResult(result);
  };

  const moveSelection = (event, i) => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const rows = resultsRef.current?.querySelectorAll('[data-result]');
    const index = i + (event.key === 'ArrowDown' ? 1 : -1);
    if (index < 0) searchInputRef.current?.focus();
    else if (rows?.[index]) {
      rows[index].focus();
      if (selectedResult) rows[index].click();
    }
  };

  const ext = (name) => name.split('.').pop().toLowerCase();
  const isImage = (name) => /^(png|jpe?g|webp|bmp|tiff?)$/.test(ext(name));
  const FileGlyph = ({name}) => isImage(name) ? <FileImage size={18}/> : ext(name) === 'pdf' ? <FileText size={18}/> : <File size={18}/>;
  const folderName = folderPath.split(/[\\/]/).filter(Boolean).at(-1) || folderPath;
  const categoryLabel = categoryId === 0 ? 'Uncategorized' : categories.find((item) => item.id === categoryId)?.name || 'All files';
  const chooseCategory = (id) => {
    setScreen('library');
    if (id !== categoryId) setLibraryPage(null);
    setCategoryId(id); setSelectedResult(null); setLibraryError('');
    if (screen === 'library' && submittedQuery && searchQuery.trim()) performSearch(null, searchMode, searchQuery, folderId, id);
    else clearSearch();
  };
  const activeResults = submittedQuery ? searchResults : (libraryPage?.results || []).map(normalizeFile);
  const switchFolder = (event) => {
    const folder = folders.find((item) => String(item.id) === event.target.value);
    if (!folder) return;
    try { window.localStorage.setItem('recall.folder',String(folder.id)); } catch { /* Session-only. */ }
    clearSearch(); setFolderId(folder.id); setFolderPath(folder.path); setCategoryId(null); setLibraryPage(null);
    setLibraryError(''); setIndexProgress(null); setIndexStatus(''); setScreen('library');
  };

  return (
    <div className="recall-shell">
      <aside className="recall-sidebar" aria-label="Library navigation">
        <div className="recall-brand"><div className="recall-logo"><Library size={21}/></div><div><strong>Recall</strong><small>Local library</small></div></div>
        <p className="recall-label">Workspace</p>
        <button type="button" className={`recall-nav ${screen === 'library' && categoryId == null ? 'active' : ''}`} onClick={() => chooseCategory(null)}><Library size={17}/> All files</button>
        <button type="button" className={`recall-nav ${screen === 'history' ? 'active' : ''}`} onClick={() => { setHistoryError(''); setScreen('history'); }}><History size={17}/> Search history</button>
        <div className="recall-category-nav">
          <div className="recall-category-heading"><span className="recall-label">Categories</span>
            <button type="button" className="recall-icon-button" aria-label="Manage categories" title="Manage categories" onClick={() => setScreen('categories')}><Settings2 size={15}/></button>
          </div>
          {[...categories,{id:0,name:'Uncategorized'}].map((item) => <button type="button" key={item.id}
            className={`recall-nav ${screen === 'library' && categoryId === item.id ? 'active' : ''}`}
            onClick={() => chooseCategory(item.id)}><Tag size={15}/><span>{item.name}</span></button>)}
        </div>
        <div className="recall-sidebar-foot"><LockKeyhole size={15}/> Files stay on this device</div>
      </aside>

      <main className="recall-main">
        <header className="recall-top">
          <div className="recall-folder-title">
            <FolderOpen size={17}/>{folders.length > 1 && folderId ? (
              <select aria-label="Indexed folder" className="recall-select" value={folderId} onChange={switchFolder} disabled={isIndexing}>
                {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.path}</option>)}
              </select>
            ) : <span title={folderPath}>{folderName || 'No folder selected'}</span>}
            {folderId && <span className="recall-muted recall-top-detail">{isIndexing ? 'Indexing…' : 'Selected folder'}</span>}
          </div>
          <div className="recall-actions">
            {folderId && !isMobile && <button type="button" className="recall-button" onClick={() => indexFolder()} disabled={isIndexing}><RefreshCw size={15}/> {isIndexing ? 'Indexing' : 'Re-index'}</button>}
            {isMobile
              ? <label className="recall-button"><FolderPlus size={15}/> Upload<input className="sr-only" type="file" multiple accept="image/*,.pdf" onChange={uploadFiles}/></label>
              : folderId && <button type="button" className="recall-button" onClick={pickFolder} disabled={isIndexing}><FolderPlus size={15}/> Change folder</button>}
          </div>
        </header>

        {pickerError && <div role="alert" className="recall-banner">{pickerError}</div>}
        {screen === 'categories' ? (
          <section className="recall-history" aria-label="Manage categories">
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
          <section className="recall-history" aria-label="Search history">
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
          <section className="recall-empty intro">
            <div className="recall-empty-icon"><FolderOpen size={28}/></div>
            <h1>Find what you remember.</h1>
            <p>Search inside your PDFs, scans, and photos. Your library is indexed locally.</p>
            {!isMobile && <button type="button" className="recall-button primary" onClick={pickFolder}><FolderPlus size={17}/> Choose a folder to index</button>}
          </section>
        ) : (
          <>
            <section className="recall-search-section" aria-label="Search library">
              <form className="recall-search" onSubmit={performSearch}>
                <Search size={19}/>
                <input type="search" ref={searchInputRef} aria-label="Search indexed files" maxLength={180} value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault(); resultsRef.current?.querySelector('[data-result]')?.focus();
                    }
                  }} placeholder="Search by filename, words inside, or what’s pictured"/>
                {searchQuery && <button type="button" className="recall-icon-button" title="Clear search" aria-label="Clear search" onClick={clearSearch}><X size={16}/></button>}
                <button type="button" className={`recall-icon-button ${isListening ? 'on' : ''}`} title="Voice input" aria-label="Voice input" aria-pressed={isListening} onClick={handleMicClick} disabled={isTranscribing}><Mic size={16}/></button>
                <button type="submit" className="recall-button primary" disabled={!searchQuery.trim()}>Search <kbd>↵</kbd></button>
              </form>
              <div className="recall-search-meta">
                <div className="recall-segmented" aria-label="Search mode">
                  {(isMobile ? ['text'] : ['all','text','visual']).map((mode) =>
                    <button key={mode} type="button" aria-pressed={searchMode === mode} onClick={() => {
                      setSearchMode(mode);
                      if (submittedQuery && searchQuery.trim()) performSearch(null, mode);
                    }}>{modeLabels[mode]}</button>)}
                </div>
                {searchWarning && <span className="recall-muted" role="status">{searchWarning}</span>}
              </div>
              {voiceError && <p className="recall-muted" role="status">{voiceError}</p>}
              {(isListening || isTranscribing) && <p className="recall-muted" role="status">{isTranscribing ? 'Transcribing…' : 'Listening…'}</p>}
            </section>

            {(indexProgress || indexStatus === 'error') && <div className={`recall-banner ${indexStatus === 'error' ? '' : 'info'}`} role="status">
              {indexStatus === 'error' ? 'Indexing failed. Check the folder and try again.' : `${indexProgress.processed ?? 0}/${indexProgress.total ?? 0} files checked${indexProgress.failed ? ` · ${indexProgress.failed} skipped` : ''}${indexProgress.visual_unavailable ? ' · Visual index unavailable' : ''}`}
            </div>}

            <div className={`recall-content ${selectedResult ? 'with-preview' : ''}`}>
              <section className="recall-results" aria-label="Files">
                <header className="recall-results-header">
                  <div><h1>{submittedQuery ? (categoryId == null ? 'Search results' : `Search in ${categoryLabel}`) : categoryLabel}</h1>
                    <p>{submittedQuery ? (isSearching ? 'Searching…' : `${activeResults.length} ${activeResults.length === 1 ? 'match' : 'matches'}`) : libraryPage ? `${libraryPage.total} ${libraryPage.total === 1 ? 'file' : 'files'}` : folderName}</p>
                  </div>
                  <div className="recall-segmented icon-segmented" aria-label="Result layout">
                    <button type="button" aria-label="List view" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><List size={17}/></button>
                    <button type="button" aria-label="Grid view" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}><LayoutGrid size={16}/></button>
                  </div>
                </header>
                {libraryError && !submittedQuery && <p className="recall-banner" role="alert">{libraryError}</p>}
                {searchError ? <div className="recall-empty compact" role="alert"><h2>Search couldn’t finish</h2><p>{searchError}</p><button className="recall-button" onClick={performSearch}>Try again</button></div>
                  : isSearching || (!submittedQuery && !libraryPage && !libraryError) ? <div className="recall-empty compact" role="status">{isSearching ? 'Searching your library…' : 'Loading your files…'}</div>
                  : activeResults.length ? (
                    <div ref={resultsRef} className={`recall-file-list ${layout === 'grid' ? 'grid-mode' : ''}`}>
                      {activeResults.map((result,i) => (
                        <button type="button" key={result.id} data-result tabIndex={0}
                          aria-pressed={selectedResult?.id === result.id} className="recall-file-row"
                          onKeyDown={(event) => moveSelection(event,i)} onClick={(event) => chooseResult(result,event)}>
                          <div className="recall-thumbnail">
                            {layout === 'grid' && isImage(result.filename)
                              ? <img loading="lazy" alt="" src={`${API_BASE}/file/${result.id}`}/>
                              : <FileGlyph name={result.filename}/>}
                          </div>
                          <div className="recall-file-copy">
                            <span className="recall-file-name" title={result.filename}>{result.filename}</span>
                            {result.excerpt && <span className="recall-excerpt"><Highlight value={result.excerpt} query={submittedQuery}/></span>}
                          </div>
                          {(result.matchType || result.categoryId != null) && <span className="recall-file-kind">{result.matchType || categories.find((item) => item.id === result.categoryId)?.name}</span>}
                        </button>
                      ))}
                    </div>
                  ) : <div className="recall-empty compact">
                    <div className="recall-empty-icon"><Search size={23}/></div>
                    <h2>{submittedQuery ? 'No matches' : categoryId == null ? 'No indexed files yet' : 'No files in this category'}</h2>
                    <p>{submittedQuery ? 'Try fewer words, switch search mode, or re-index after adding files.' : categoryId == null ? 'Index this folder to browse and search its supported files.' : 'Find a file in All files and assign a category in its preview.'}</p>
                  </div>}
                {!submittedQuery && libraryPage?.next_offset != null && <div className="recall-pagination">
                  <button type="button" className="recall-button" disabled={pageLoading} onClick={loadMore}>{pageLoading ? 'Loading…' : 'Load more files'}</button>
                </div>}
              </section>
              {selectedResult && <aside className="recall-preview" aria-label="File preview">
                <div className="recall-preview-top">
                  <div><span className="recall-label">Preview</span><h2>{selectedResult.filename}</h2></div>
                  <button className="recall-icon-button" type="button" aria-label="Close preview" onClick={closePreview}><X size={17}/></button>
                </div>
                <div className="recall-preview-body">
                  {isImage(selectedResult.filename) ? <img src={`${API_BASE}/file/${selectedResult.id}`} alt={selectedResult.filename} onError={() => setPreviewError('Image preview is unavailable.')}/>
                    : ext(selectedResult.filename) === 'pdf' ? <iframe title={selectedResult.filename} src={`${API_BASE}/file/${selectedResult.id}`}/>
                    : <p className="recall-muted">Preview unavailable for this file type.</p>}
                </div>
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
                <div className="recall-preview-actions">
                  {!isMobile && <><button className="recall-button primary" onClick={() => openResult(selectedResult)}><ArrowDownRight size={15}/> Open file</button>
                    <button className="recall-button" onClick={() => openResult(selectedResult,true)}>Show in folder</button></>}
                  <small className="recall-preview-path" title={selectedResult.path}>{selectedResult.path}</small>
                </div>
              </aside>}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

export default App;
