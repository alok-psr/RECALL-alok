import { useState, useRef, useEffect } from 'react';
import { Mic, Search, Folder, FolderOpen, FileText, FileImage, File, X, Sparkles, ServerCrash } from 'lucide-react';

const API_BASE = 'http://localhost:8000';

function App() {
  const [view, setView] = useState('home'); // 'home' or 'search'
  const [folderPath, setFolderPath] = useState('');
  
  // Home View State
  const [isIndexing, setIsIndexing] = useState(false);
  const [indexStatus, setIndexStatus] = useState(''); // 'indexing', 'done', 'error'
  
  // Search View State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState('text'); // 'text' or 'smart'
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchError, setSearchError] = useState('');
  
  // Preview State
  const [selectedResult, setSelectedResult] = useState(null);

  // Web Speech API
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef(null);

  useEffect(() => {
    if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = false;
      recognitionRef.current.interimResults = false;

      recognitionRef.current.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        setSearchQuery(transcript);
        setIsListening(false);
      };

      recognitionRef.current.onerror = () => {
        setIsListening(false);
      };
      
      recognitionRef.current.onend = () => {
        setIsListening(false);
      };
    }
  }, []);

  const handleMicClick = () => {
    if (!recognitionRef.current) {
      alert("Web Speech API is not supported in this browser.");
      return;
    }
    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      recognitionRef.current.start();
      setIsListening(true);
    }
  };

  const pickFolder = async () => {
    try {
      const res = await fetch(`${API_BASE}/pick-folder`);
      if (!res.ok) throw new Error('Failed to pick folder');
      const data = await res.json();
      if (data.folder_path) {
        setFolderPath(data.folder_path);
        setIndexStatus('');
      }
    } catch (err) {
      console.error(err);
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
      if (!res.ok) throw new Error('Indexing failed');
      setIndexStatus('done');
    } catch (err) {
      console.error(err);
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
      let url = '';
      if (searchMode === 'text') {
        url = `${API_BASE}/ocr_search?qry=${encodeURIComponent(searchQuery)}`;
      } else {
        url = `${API_BASE}/full_search?qry=${encodeURIComponent(searchQuery)}&folder_path=${encodeURIComponent(folderPath)}`;
      }
      
      const res = await fetch(url);
      if (!res.ok) throw new Error('Search request failed');
      
      const data = await res.json();
      setTimeout(() => setSearchResults(data || []), 50); // Small delay for snappy fade-in
    } catch (err) {
      console.error(err);
      setSearchError('Error performing search. Check terminal for backend issues.');
    } finally {
      setIsSearching(false);
    }
  };

  const getFileIcon = (filename) => {
    const ext = filename.split('.').pop().toLowerCase();
    if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
      return <FileImage className="w-6 h-6 text-foreground/70" />;
    }
    if (['txt', 'md', 'pdf', 'csv', 'json'].includes(ext)) {
      return <FileText className="w-6 h-6 text-foreground/70" />;
    }
    return <File className="w-6 h-6 text-foreground/70" />;
  };

  const isImage = (filename) => {
    if(!filename) return false;
    const ext = filename.split('.').pop().toLowerCase();
    return ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
  };

  return (
    <div className="min-h-screen bg-[#111111] text-[#e8e8e8] font-sans selection:bg-accent/30 selection:text-accent flex flex-col items-center">
      {/* Home View */}
      {view === 'home' && (
        <div className="w-full max-w-2xl px-6 pt-16 animate-in fade-in duration-150">
          <div className="mb-16">
            <h1 className="text-xl font-medium tracking-tight text-foreground/90">Recall</h1>
            <p className="text-sm text-foreground/50 mt-1">Local visual and semantic file search</p>
          </div>
          
          <div className="flex flex-col items-start gap-6">
            <button 
              onClick={pickFolder}
              className="group flex items-center gap-3 px-5 py-3 bg-[#1a1a1a] hover:bg-[#222222] border border-[#2a2a2a] rounded-none transition-colors duration-150"
            >
              <FolderOpen className="w-5 h-5 text-accent" />
              <span className="font-medium">Select Folder</span>
            </button>
            
            {folderPath && (
              <div className="w-full animate-in fade-in slide-in-from-top-2 duration-150">
                <div className="font-mono text-xs text-foreground/60 bg-[#1a1a1a] p-3 border border-[#2a2a2a] break-all">
                  {folderPath}
                </div>
                
                <div className="flex items-center gap-4 mt-8">
                  <button 
                    onClick={indexFolder}
                    disabled={isIndexing}
                    className="flex items-center gap-2 px-6 py-2.5 bg-accent hover:bg-amber-400 text-[#111111] font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-150"
                  >
                    {isIndexing ? 'Indexing... please wait' : indexStatus === 'done' ? 'Done' : 'Index Folder'}
                  </button>
                  
                  <button 
                    onClick={() => {
                        setView('search');
                        // if we already have a folder, they probably want to search it
                    }}
                    className="px-6 py-2.5 bg-transparent border border-accent text-accent hover:bg-accent/10 transition-colors duration-150 font-medium"
                  >
                    Go to Search
                  </button>
                </div>
                {indexStatus === 'error' && (
                  <p className="text-red-400 text-sm mt-3 flex items-center gap-2">
                    <ServerCrash className="w-4 h-4" /> Indexing failed. Check logs.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Search View */}
      {view === 'search' && (
        <div className="w-full max-w-4xl px-6 pt-12 pb-24 flex flex-col h-screen overflow-hidden animate-in fade-in duration-150">
          {/* Header */}
          <div className="flex items-center justify-between mb-12 shrink-0">
            <button 
              onClick={() => setView('home')}
              className="text-foreground/50 hover:text-foreground text-sm font-medium transition-colors duration-150"
            >
              ← Back
            </button>
            <div className="font-mono text-xs text-foreground/40 hidden sm:block">
              {folderPath}
            </div>
          </div>
          
          {/* Search Bar */}
          <div className="w-full max-w-2xl mx-auto shrink-0 z-10">
            <form onSubmit={performSearch} className="relative group">
              <div className="absolute left-4 top-1/2 -translate-y-1/2">
                <Search className="w-5 h-5 text-foreground/40 group-focus-within:text-accent transition-colors duration-150" />
              </div>
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="What are you looking for?"
                className="w-full bg-[#1a1a1a] text-foreground border border-[#2a2a2a] focus:border-accent outline-none py-4 pl-12 pr-14 text-lg placeholder:text-foreground/30 transition-colors duration-150"
              />
              <button
                type="button"
                onClick={handleMicClick}
                className={`absolute right-4 top-1/2 -translate-y-1/2 p-1.5 transition-colors duration-150 ${
                  isListening ? 'text-accent animate-pulse' : 'text-foreground/40 hover:text-foreground'
                }`}
                title="Voice Search"
              >
                <Mic className="w-5 h-5" />
              </button>
            </form>
            
            {/* Toggle Switch */}
            <div className="flex items-center justify-center gap-0 mt-6 font-mono text-xs tracking-wider uppercase">
              <button
                onClick={() => setSearchMode('text')}
                className={`px-4 py-2 transition-colors duration-150 border border-[#2a2a2a] ${
                  searchMode === 'text' 
                    ? 'bg-accent/10 border-accent/30 text-accent' 
                    : 'bg-[#1a1a1a] text-foreground/40 hover:text-foreground'
                }`}
              >
                Text Search
              </button>
              <button
                onClick={() => setSearchMode('smart')}
                className={`px-4 py-2 transition-colors duration-150 border border-[#2a2a2a] border-l-0 ${
                  searchMode === 'smart' 
                    ? 'bg-accent/10 border-accent/30 text-accent flex items-center gap-1.5' 
                    : 'bg-[#1a1a1a] text-foreground/40 hover:text-foreground flex items-center gap-1.5'
                }`}
                title="Requires folder path to be set"
              >
                <Sparkles className="w-3 h-3" />
                Smart Search
              </button>
            </div>
          </div>
          
          {/* Results Area */}
          <div className="flex-1 mt-12 overflow-y-auto no-scrollbar">
            {isSearching ? (
              <div className="flex items-center justify-center h-40">
                <div className="text-foreground/50 flex items-center gap-3 pulse font-mono text-sm">
                  <div className="w-2 h-2 bg-accent rounded-full animate-bounce" style={{animationDuration: '0.5s'}}></div>
                  Searching...
                </div>
              </div>
            ) : searchError ? (
              <div className="text-center text-red-400 mt-10">
                {searchError}
              </div>
            ) : searchResults.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 pb-8 animate-in fade-in duration-150">
                {searchResults.map((result, idx) => (
                  <div
                    key={idx}
                    onClick={() => setSelectedResult(result)}
                    className="group bg-[#1a1a1a] border border-[#2a2a2a] hover:border-accent/40 cursor-pointer flex flex-col h-48 transition-all duration-150 relative overflow-hidden"
                  >
                    <div className="flex-1 flex items-center justify-center bg-[#151515] p-4">
                      {isImage(result.filename) && result.thumbnail ? (
                        <img 
                          src={`data:image/jpeg;base64,${result.thumbnail}`} 
                          alt={result.filename} 
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        getFileIcon(result.filename)
                      )}
                    </div>
                    <div className="p-3 border-t border-[#2a2a2a] group-hover:bg-accent/5 transition-colors duration-150">
                      <p className="text-xs font-mono truncate" title={result.filename}>
                        {result.filename}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : searchQuery && !isSearching ? (
              <div className="text-center text-foreground/40 mt-20 font-mono text-sm">
                No results found.
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Preview Overlay */}
      {selectedResult && (
        <div className="fixed inset-0 z-50 bg-[#111111]/95 backdrop-blur-sm flex items-center justify-center animate-in fade-in duration-150">
          <button 
            onClick={() => setSelectedResult(null)}
            className="absolute top-6 right-6 p-2 text-foreground/50 hover:text-foreground transition-colors duration-150"
          >
            <X className="w-6 h-6" />
          </button>
          
          <div className="w-full max-w-5xl h-[80vh] flex flex-col p-6">
            <div className="font-mono text-xs text-accent mb-6 bg-accent/10 py-2 px-4 border border-accent/20 inline-block self-start break-all">
              {selectedResult.path || selectedResult.filename}
            </div>
            
            <div className="flex-1 border border-[#2a2a2a] bg-[#151515] flex items-center justify-center p-8 overflow-hidden relative">
              {isImage(selectedResult.filename) ? (
                 selectedResult.thumbnail ? (
                  <img 
                    src={`data:image/jpeg;base64,${selectedResult.thumbnail}`} 
                    alt={selectedResult.filename} 
                    className="max-h-full max-w-full object-contain"
                  />
                 ) : (
                   <span className="text-foreground/40 font-mono text-sm">(Full Image Path Available Above)</span>
                 )
              ) : (
                <div className="flex flex-col items-center gap-4 text-foreground/40">
                  {getFileIcon(selectedResult.filename)}
                  <span className="font-mono text-xs">Preview not available for this file type</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
