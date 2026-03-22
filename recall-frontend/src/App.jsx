import { useState, useRef, useEffect } from 'react';
import { Mic, Search, FolderOpen, FileText, FileImage, File, X, Sparkles, ServerCrash, Eye, AlignLeft } from 'lucide-react';

const API_BASE = 'http://localhost:8000';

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
  const recognitionRef = useRef(null);

  useEffect(() => {
    if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = false;
      recognitionRef.current.interimResults = false;
      recognitionRef.current.lang = 'en-IN';
      recognitionRef.current.onresult = (e) => {
        setSearchQuery(e.results[0][0].transcript);
        setIsListening(false);
      };
      recognitionRef.current.onerror = () => setIsListening(false);
      recognitionRef.current.onend = () => setIsListening(false);
    }
  }, []);

  const handleMicClick = () => {
    if (!recognitionRef.current) { alert('Voice not supported in this browser.'); return; }
    if (isListening) { recognitionRef.current.stop(); setIsListening(false); }
    else { recognitionRef.current.start(); setIsListening(true); }
  };

  const pickFolder = async () => {
    try {
      const res = await fetch(`${API_BASE}/pick_folder`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (data.folder_path) { setFolderPath(data.folder_path); setIndexStatus(''); }
    } catch { alert('Error selecting folder. Ensure backend is running.'); }
  };

  const indexFolder = async () => {
    if (!folderPath) return;
    setIsIndexing(true); setIndexStatus('indexing');
    try {
      const res = await fetch(`${API_BASE}/index_files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_path: folderPath }),
      });
      if (!res.ok) throw new Error();
      setIndexStatus('done');
    } catch { setIndexStatus('error'); }
    finally { setIsIndexing(false); }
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
        // text search — tag every result as 'text'
        const normalized = (data || []).map(i => ({
          path: i.file_path,
          filename: i.file_path.split('/').pop(),
          matchType: 'text',
        }));
        setTimeout(() => setSearchResults(normalized), 50);

      } else {
        const res = await fetch(`${API_BASE}/full_search?qry=${encodeURIComponent(searchQuery)}&folder_path=${encodeURIComponent(folderPath)}`);
        if (!res.ok) throw new Error();
        const data = await res.json();

        const clipPaths = new Set(data.clip_path || []);
        const ocrPaths = new Set(data.ocr_path || []);
        const allPaths = new Set([...clipPaths, ...ocrPaths]);

        // merge into one list, tag each with its match type
        const normalized = [...allPaths].map(p => ({
          path: p,
          filename: p.split('/').pop(),
          matchType: clipPaths.has(p) && ocrPaths.has(p) ? 'both' : clipPaths.has(p) ? 'visual' : 'text',
        }));

        // sort: both > visual > text
        const order = { both: 0, visual: 1, text: 2 };
        normalized.sort((a, b) => order[a.matchType] - order[b.matchType]);

        setTimeout(() => setSearchResults(normalized), 50);
      }
    } catch { setSearchError('Search failed. Check terminal for backend issues.'); }
    finally { setIsSearching(false); }
  };

  const getFileIcon = (filename) => {
    if (!filename) return <File className="w-6 h-6 text-[#e8e8e8]/40" />;
    const ext = filename.split('.').pop().toLowerCase();
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'tiff', 'bmp'].includes(ext)) return <FileImage className="w-6 h-6 text-[#e8e8e8]/40" />;
    if (['txt', 'md', 'pdf', 'csv', 'json'].includes(ext)) return <FileText className="w-6 h-6 text-[#e8e8e8]/40" />;
    return <File className="w-6 h-6 text-[#e8e8e8]/40" />;
  };

  const isImageFile = (filename) => {
    if (!filename) return false;
    return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'tiff', 'bmp'].includes(filename.split('.').pop().toLowerCase());
  };

  // tag config per match type
  const matchTag = {
    visual: { label: 'Visual', icon: <Eye className="w-2.5 h-2.5" />, style: 'bg-[#f59e0b]/15 text-[#f59e0b] border-[#f59e0b]/30' },
    text:   { label: 'Text',   icon: <AlignLeft className="w-2.5 h-2.5" />, style: 'bg-[#e8e8e8]/8 text-[#e8e8e8]/50 border-[#e8e8e8]/15' },
    both:   { label: 'Both',   icon: <Sparkles className="w-2.5 h-2.5" />, style: 'bg-[#f59e0b]/20 text-[#f59e0b] border-[#f59e0b]/40' },
  };

  const ResultCard = ({ result }) => {
    const tag = matchTag[result.matchType];
    return (
      <div
        onClick={() => setSelectedResult(result)}
        className="group bg-[#1a1a1a] border border-[#2a2a2a] hover:border-[#f59e0b]/40 cursor-pointer flex flex-col h-44 transition-all duration-[120ms] overflow-hidden relative"
      >
        {/* match tag — top left corner */}
        {result.matchType && (
          <div className={`absolute top-2 left-2 z-10 flex items-center gap-1 px-1.5 py-0.5 border text-[10px] font-mono uppercase tracking-wider ${tag.style}`}>
            {tag.icon}
            {tag.label}
          </div>
        )}

        <div className="flex-1 flex items-center justify-center bg-[#151515] p-4">
          {isImageFile(result.filename) ? (
            <img
              src={`${API_BASE}/file?path=${encodeURIComponent(result.path)}`}
              alt={result.filename}
              className="max-h-full max-w-full object-contain"
              onError={(e) => { e.target.style.display = 'none'; }}
            />
          ) : (
            <div className="flex items-center justify-center w-full h-full">
              {getFileIcon(result.filename)}
            </div>
          )}
        </div>

        <div className="p-2.5 border-t border-[#2a2a2a] group-hover:bg-[#f59e0b]/5 transition-colors duration-[120ms]">
          <p className="text-xs font-mono truncate text-[#e8e8e8]/70" title={result.filename}>
            {result.filename}
          </p>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#111111] text-[#e8e8e8] font-sans flex flex-col items-center">

      {/* ── HOME ── */}
      {view === 'home' && (
        <div className="w-full max-w-2xl px-6 pt-16" style={{ animation: 'fadeIn 0.15s ease' }}>
          <div className="mb-16">
            <h1 className="text-2xl font-semibold tracking-tight text-[#e8e8e8]">Recall</h1>
            <p className="text-sm text-[#e8e8e8]/40 mt-1">Find anything in your files — instantly.</p>
          </div>

          <div className="flex flex-col items-start gap-6">
            <button
              onClick={pickFolder}
              className="flex items-center gap-3 px-5 py-3 bg-[#1a1a1a] hover:bg-[#222222] border border-[#2a2a2a] transition-colors duration-[120ms]"
            >
              <FolderOpen className="w-5 h-5 text-[#f59e0b]" />
              <span className="font-medium text-sm">Select Folder</span>
            </button>

            {folderPath && (
              <div className="w-full" style={{ animation: 'fadeSlideIn 0.15s ease' }}>
                <div className="font-mono text-xs text-[#e8e8e8]/50 bg-[#1a1a1a] p-3 border border-[#2a2a2a] break-all">
                  {folderPath}
                </div>
                <div className="flex items-center gap-4 mt-8">
                  <button
                    onClick={indexFolder}
                    disabled={isIndexing}
                    className="flex items-center gap-2 px-6 py-2.5 bg-[#f59e0b] hover:bg-amber-400 text-[#111111] font-medium text-sm disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-[120ms]"
                  >
                    {isIndexing ? 'Indexing... please wait' : indexStatus === 'done' ? '✓ Done' : 'Index Folder'}
                  </button>
                  <button
                    onClick={() => setView('search')}
                    className="px-6 py-2.5 bg-transparent border border-[#f59e0b] text-[#f59e0b] hover:bg-[#f59e0b]/10 transition-colors duration-[120ms] font-medium text-sm"
                  >
                    Go to Search →
                  </button>
                </div>
                {indexStatus === 'error' && (
                  <p className="text-red-400 text-sm mt-3 flex items-center gap-2">
                    <ServerCrash className="w-4 h-4" /> Indexing failed. Check backend logs.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── SEARCH ── */}
      {view === 'search' && (
        <div
          className="w-full max-w-4xl px-6 pt-12 pb-24 flex flex-col"
          style={{ height: '100vh', animation: 'fadeIn 0.15s ease' }}
        >
          <div className="flex items-center justify-between mb-12 shrink-0">
            <button
              onClick={() => setView('home')}
              className="text-[#e8e8e8]/40 hover:text-[#e8e8e8] text-sm transition-colors duration-[120ms]"
            >
              ← Back
            </button>
            <div className="font-mono text-xs text-[#e8e8e8]/30 hidden sm:block truncate max-w-xs">
              {folderPath}
            </div>
          </div>

          <div className="w-full max-w-2xl mx-auto shrink-0">
            <form onSubmit={performSearch} className="relative group">
              <div className="absolute left-4 top-1/2 -translate-y-1/2">
                <Search className="w-5 h-5 text-[#e8e8e8]/30 group-focus-within:text-[#f59e0b] transition-colors duration-[120ms]" />
              </div>
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="What are you looking for?"
                className="w-full bg-[#1a1a1a] text-[#e8e8e8] border border-[#2a2a2a] focus:border-[#f59e0b] outline-none py-4 pl-12 pr-14 text-lg placeholder:text-[#e8e8e8]/20 transition-colors duration-[120ms]"
              />
              <button
                type="button"
                onClick={handleMicClick}
                className={`absolute right-4 top-1/2 -translate-y-1/2 p-1.5 transition-colors duration-[120ms] ${isListening ? 'text-[#f59e0b]' : 'text-[#e8e8e8]/30 hover:text-[#e8e8e8]'}`}
              >
                <Mic className={`w-5 h-5 ${isListening ? 'animate-pulse' : ''}`} />
              </button>
            </form>

            <div className="flex items-center justify-center mt-6 font-mono text-xs tracking-wider uppercase">
              <button
                onClick={() => setSearchMode('text')}
                className={`px-5 py-2 border transition-colors duration-[120ms] ${searchMode === 'text' ? 'bg-[#f59e0b]/10 border-[#f59e0b]/40 text-[#f59e0b]' : 'bg-[#1a1a1a] border-[#2a2a2a] text-[#e8e8e8]/30 hover:text-[#e8e8e8]'}`}
              >
                Text Search
              </button>
              <button
                onClick={() => setSearchMode('smart')}
                className={`px-5 py-2 border border-l-0 transition-colors duration-[120ms] flex items-center gap-1.5 ${searchMode === 'smart' ? 'bg-[#f59e0b]/10 border-[#f59e0b]/40 text-[#f59e0b]' : 'bg-[#1a1a1a] border-[#2a2a2a] text-[#e8e8e8]/30 hover:text-[#e8e8e8]'}`}
              >
                <Sparkles className="w-3 h-3" />
                Smart Search
              </button>
            </div>
          </div>

          <div className="flex-1 mt-12 overflow-y-auto" style={{ scrollbarWidth: 'none' }}>
            {isSearching ? (
              <div className="flex items-center justify-center h-40">
                <div className="text-[#e8e8e8]/40 flex items-center gap-3 font-mono text-sm">
                  <div className="w-1.5 h-1.5 bg-[#f59e0b] rounded-full" style={{ animation: 'bounce 0.5s infinite' }} />
                  Searching...
                </div>
              </div>

            ) : searchError ? (
              <div className="text-center text-red-400 mt-10 text-sm font-mono">{searchError}</div>

            ) : searchResults.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pb-8" style={{ animation: 'fadeIn 0.15s ease' }}>
                {searchResults.map((result, idx) => <ResultCard key={idx} result={result} />)}
              </div>

            ) : searchQuery && !isSearching ? (
              <div className="text-center text-[#e8e8e8]/30 mt-20 font-mono text-sm">No results found.</div>
            ) : null}
          </div>
        </div>
      )}

      {/* ── PREVIEW ── */}
      {selectedResult && (
        <div
          className="fixed inset-0 z-50 bg-[#111111]/96 flex items-center justify-center"
          style={{ animation: 'fadeIn 0.15s ease' }}
        >
          <button
            onClick={() => setSelectedResult(null)}
            className="absolute top-6 right-6 p-2 text-[#e8e8e8]/40 hover:text-[#e8e8e8] transition-colors duration-[120ms]"
          >
            <X className="w-6 h-6" />
          </button>
          <div className="w-full max-w-4xl px-6 flex flex-col" style={{ height: '80vh' }}>
            <div className="font-mono text-xs text-[#f59e0b] mb-6 bg-[#f59e0b]/10 py-2 px-4 border border-[#f59e0b]/20 self-start break-all">
              {selectedResult.path}
            </div>
            <div className="flex-1 border border-[#2a2a2a] bg-[#151515] flex items-center justify-center p-8 overflow-hidden">
              {isImageFile(selectedResult.filename) ? (
                <img
                  src={`${API_BASE}/file?path=${encodeURIComponent(selectedResult.path)}`}
                  alt={selectedResult.filename}
                  className="max-h-full max-w-full object-contain"
                  onError={(e) => { e.target.style.display = 'none'; }}
                />
              ) : (
                <div className="flex flex-col items-center gap-4 text-[#e8e8e8]/30">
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
        @keyframes fadeSlideIn { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes bounce { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
        *::-webkit-scrollbar { display: none; }
        * { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </div>
  );
}

export default App;