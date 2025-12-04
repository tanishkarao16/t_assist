'use client';

import { useState, useRef } from 'react';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  fileName?: string;
  fileSize?: string;
  error?: boolean;
}

interface WindowWithAudioContext extends Window {
  webkitAudioContext?: typeof AudioContext;
}

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Format file size
  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
  };

  // Compress audio file
  const compressAudio = async (file: File, targetSizeKB: number = 200): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      const windowWithAudio = window as WindowWithAudioContext;
      const AudioContextClass = window.AudioContext || windowWithAudio.webkitAudioContext;
      
      if (!AudioContextClass) {
        console.log('AudioContext not supported, returning original file');
        resolve(file);
        return;
      }

      const audioContext = new AudioContextClass();
      const reader = new FileReader();

      reader.onload = async (e) => {
        try {
          const arrayBuffer = e.target?.result as ArrayBuffer;
          const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

          // Start with moderate compression, increase if needed
          let sampleRate = 16000;
          let bitDepth = 16;
          
          // If file is very large, use more aggressive settings
          const fileSizeKB = file.size / 1024;
          if (fileSizeKB > 500) {
            sampleRate = 8000;
            bitDepth = 8;
          }

          const offlineContext = new OfflineAudioContext(
            1, // Mono
            audioBuffer.duration * sampleRate,
            sampleRate
          );

          const source = offlineContext.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(offlineContext.destination);
          source.start();

          const renderedBuffer = await offlineContext.startRendering();
          const wav = audioBufferToWav(renderedBuffer, bitDepth);
          const blob = new Blob([wav], { type: 'audio/wav' });
          
          console.log(`Compressed: ${(file.size / 1024).toFixed(2)}KB → ${(blob.size / 1024).toFixed(2)}KB`);
          
          resolve(blob);
        } catch (error) {
          console.error('Compression error:', error);
          resolve(file);
        }
      };

      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsArrayBuffer(file);
    });
  };

  // Convert AudioBuffer to WAV
  const audioBufferToWav = (buffer: AudioBuffer, bitDepth: number = 16): ArrayBuffer => {
    const bytesPerSample = bitDepth / 8;
    const length = buffer.length * buffer.numberOfChannels * bytesPerSample + 44;
    const arrayBuffer = new ArrayBuffer(length);
    const view = new DataView(arrayBuffer);
    const channels: Float32Array[] = [];
    let offset = 0;
    let pos = 0;

    const setUint16 = (data: number) => {
      view.setUint16(pos, data, true);
      pos += 2;
    };
    const setUint32 = (data: number) => {
      view.setUint32(pos, data, true);
      pos += 4;
    };

    setUint32(0x46464952); // "RIFF"
    setUint32(length - 8);
    setUint32(0x45564157); // "WAVE"
    setUint32(0x20746d66); // "fmt "
    setUint32(16);
    setUint16(1); // PCM
    setUint16(buffer.numberOfChannels);
    setUint32(buffer.sampleRate);
    setUint32(buffer.sampleRate * bytesPerSample * buffer.numberOfChannels);
    setUint16(buffer.numberOfChannels * bytesPerSample);
    setUint16(bitDepth);
    setUint32(0x61746164); // "data"
    setUint32(length - pos - 4);

    for (let i = 0; i < buffer.numberOfChannels; i++) {
      channels.push(buffer.getChannelData(i));
    }

    if (bitDepth === 8) {
      while (pos < length) {
        for (let i = 0; i < buffer.numberOfChannels; i++) {
          const sample = Math.max(-1, Math.min(1, channels[i][offset]));
          const intSample = Math.floor((sample + 1) * 127.5);
          view.setUint8(pos, intSample);
          pos += 1;
        }
        offset++;
      }
    } else {
      while (pos < length) {
        for (let i = 0; i < buffer.numberOfChannels; i++) {
          let sample = Math.max(-1, Math.min(1, channels[i][offset]));
          sample = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
          view.setInt16(pos, sample, true);
          pos += 2;
        }
        offset++;
      }
    }

    return arrayBuffer;
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const validTypes = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/m4a', 'audio/ogg', 'audio/webm', 'audio/x-m4a'];
      const isValidType = validTypes.some(type => 
        file.type === type || file.name.toLowerCase().endsWith(type.split('/')[1])
      );
      
      if (!isValidType) {
        alert('Please select a valid audio file (MP3, WAV, M4A, OGG, WebM)');
        return;
      }

      const sizeMB = file.size / (1024 * 1024);
      if (sizeMB > 100) {
        alert(`File is too large (${formatFileSize(file.size)}). Maximum size is 100MB.`);
        return;
      }

      setSelectedFile(file);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!selectedFile) {
      alert('Please select an audio file first');
      return;
    }
  
    setIsProcessing(true);
    setUploadProgress(0);
  
    const userMessage: Message = {
      role: 'user',
      content: 'Processing audio file...',
      fileName: selectedFile.name,
      fileSize: formatFileSize(selectedFile.size),
    };
    setMessages(prev => [...prev, userMessage]);
  
    try {
      // Compress if file is larger than 500KB
      let fileToUpload: Blob = selectedFile;
      const fileSizeKB = selectedFile.size / 1024;
      
      if (fileSizeKB > 500) {
        setUploadProgress(10);
        console.log('Compressing audio...');
        fileToUpload = await compressAudio(selectedFile);
        setUploadProgress(30);
      } else {
        setUploadProgress(20);
      }
  
      const formData = new FormData();
      formData.append('audio', fileToUpload, selectedFile.name);
      formData.append('message', 'Please transcribe this audio, translate it to English, and provide a comprehensive summary with main topics, key points, action items, and important details.');
  
      setUploadProgress(50);
  
      const response = await fetch('/api/chat', {
        method: 'POST',
        body: formData,
      });
  
      setUploadProgress(80);
  
      // Read JSON once
      const data = await response.json();
  
      setUploadProgress(100);
  
      if (!response.ok) {
        // Show debug info if available
        if (data.debug) {
          console.log('=== DEBUG INFO ===');
          console.log('File size:', data.debug.fileSize, 'KB');
          console.log('Base64 size:', data.debug.base64Size, 'KB');
          console.log('Request size:', data.debug.requestSize, 'KB');
        }
        
        throw new Error(data.error || 'Failed to process audio');
      }
  
      const assistantMessage: Message = {
        role: 'assistant',
        content: data.response || data.chatMessage || 'No response received',
      };
      setMessages(prev => [...prev, assistantMessage]);
  
    } catch (error) {
      console.error('Error:', error);
      const errorMessage: Message = {
        role: 'assistant',
        content: `Error: ${error instanceof Error ? error.message : 'Unknown error occurred'}`,
        error: true,
      };
      setMessages(prev => [...prev, errorMessage]);
    } finally {
      setIsProcessing(false);
      setUploadProgress(0);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };
  

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-50 via-white to-purple-50">
      <header className="bg-white/80 backdrop-blur-sm border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="text-4xl">🎙️</div>
            <div>
              <h1 className="text-2xl font-bold bg-gradient-to-r from-indigo-600 to-purple-600 bg-clip-text text-transparent">
                T-Assist
              </h1>
              <p className="text-sm text-gray-600">Audio Translation & Summary Assistant</p>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-8">
        <div className="space-y-6 mb-8">
          {messages.length === 0 ? (
            <div className="text-center py-16">
              <div className="text-6xl mb-4">🎵</div>
              <h2 className="text-2xl font-semibold text-gray-700 mb-2">
                Welcome to T-Assist!
              </h2>
              <p className="text-gray-600 max-w-md mx-auto">
                Upload an audio file to get instant transcription, translation, and intelligent summaries.
              </p>
              <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4 max-w-3xl mx-auto">
                <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
                  <div className="text-3xl mb-2">📝</div>
                  <h3 className="font-semibold text-gray-800 mb-1">Transcribe</h3>
                  <p className="text-sm text-gray-600">Accurate speech-to-text conversion</p>
                </div>
                <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
                  <div className="text-3xl mb-2">🌐</div>
                  <h3 className="font-semibold text-gray-800 mb-1">Translate</h3>
                  <p className="text-sm text-gray-600">Instant English translation</p>
                </div>
                <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
                  <div className="text-3xl mb-2">✨</div>
                  <h3 className="font-semibold text-gray-800 mb-1">Summarize</h3>
                  <p className="text-sm text-gray-600">AI-powered key insights</p>
                </div>
              </div>
            </div>
          ) : (
            messages.map((message, index) => (
              <div
                key={index}
                className={`flex gap-4 ${
                  message.role === 'user' ? 'justify-end' : 'justify-start'
                }`}
              >
                {message.role === 'assistant' && (
                  <div className="flex-shrink-0 w-10 h-10 rounded-full bg-gradient-to-br from-indigo-500 to-purple-500 flex items-center justify-center text-white text-xl">
                    🤖
                  </div>
                )}
                
                <div
                  className={`max-w-3xl rounded-2xl px-6 py-4 ${
                    message.role === 'user'
                      ? 'bg-gradient-to-br from-indigo-500 to-purple-500 text-white'
                      : message.error
                      ? 'bg-red-50 border-2 border-red-200 text-red-800'
                      : 'bg-white shadow-md border border-gray-100'
                  }`}
                >
                  {message.fileName && (
                    <div className="flex items-center gap-2 mb-3 pb-3 border-b border-white/20">
                      <span className="text-2xl">📎</span>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium truncate">{message.fileName}</p>
                        {message.fileSize && (
                          <p className="text-sm opacity-80">{message.fileSize}</p>
                        )}
                      </div>
                    </div>
                  )}
                  
                  <div className={`prose max-w-none ${
                    message.role === 'user' ? 'prose-invert' : ''
                  }`}>
                    {message.content.split('\n').map((line, i) => (
                      <p key={i} className="mb-2 last:mb-0">
                        {line}
                      </p>
                    ))}
                  </div>
                </div>

                {message.role === 'user' && (
                  <div className="flex-shrink-0 w-10 h-10 rounded-full bg-gradient-to-br from-gray-600 to-gray-800 flex items-center justify-center text-white text-xl">
                    👤
                  </div>
                )}
              </div>
            ))
          )}

          {isProcessing && uploadProgress > 0 && (
            <div className="bg-white rounded-2xl shadow-md border border-gray-100 p-6">
              <div className="flex items-center gap-3 mb-3">
                <div className="animate-spin text-2xl">⚙️</div>
                <span className="font-medium text-gray-700">
                  {uploadProgress < 30 ? 'Compressing audio...' :
                   uploadProgress < 60 ? 'Uploading...' :
                   uploadProgress < 90 ? 'Processing with AI...' :
                   'Finalizing...'}
                </span>
              </div>
              <div className="w-full bg-gray-200 rounded-full h-3 overflow-hidden">
                <div
                  className="bg-gradient-to-r from-indigo-500 to-purple-500 h-full transition-all duration-500 ease-out"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
              <p className="text-sm text-gray-500 mt-2">{uploadProgress}% complete</p>
            </div>
          )}
        </div>

        <div className="sticky bottom-4">
          <form onSubmit={handleSubmit} className="bg-white rounded-2xl shadow-xl border border-gray-200 p-6">
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Select Audio File
                </label>
                <div className="flex gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm"
                    onChange={handleFileSelect}
                    disabled={isProcessing}
                    className="flex-1 text-sm text-gray-600 file:mr-4 file:py-3 file:px-6 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-gradient-to-r file:from-indigo-500 file:to-purple-500 file:text-white hover:file:from-indigo-600 hover:file:to-purple-600 file:cursor-pointer file:transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>
                
                {selectedFile && (
                  <div className="mt-3 flex items-center gap-2 text-sm text-green-600 bg-green-50 px-4 py-2 rounded-lg">
                    <span className="text-lg">✓</span>
                    <span>
                      Selected: <strong>{selectedFile.name}</strong> ({formatFileSize(selectedFile.size)})
                    </span>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={!selectedFile || isProcessing}
                className="w-full bg-gradient-to-r from-indigo-500 to-purple-500 text-white font-semibold py-4 px-6 rounded-xl hover:from-indigo-600 hover:to-purple-600 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg hover:shadow-xl flex items-center justify-center gap-2 text-lg"
              >
                {isProcessing ? (
                  <>
                    <div className="animate-spin text-2xl">⚙️</div>
                    Processing...
                  </>
                ) : (
                  <>
                    <span className="text-2xl">🚀</span>
                    Translate & Summarize
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </main>

      <footer className="text-center py-8 text-sm text-gray-600">
        <p>
          Powered by <strong className="text-indigo-600">Japan AI</strong> • Built for Hackathon 2025
        </p>
      </footer>
    </div>
  );
}
