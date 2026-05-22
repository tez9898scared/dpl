"use client";

import { useState, useCallback, useEffect } from "react";
import JSZip from "jszip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const ADMIN_PASSWORD = "300";
const MAX_SIZE_MB = 550;
const MAX_SIZE_BYTES = MAX_SIZE_MB * 1024 * 1024;


interface UploadedFile {
  name: string;
  size: number;
  url: string;
}

export default function FolderDownloader() {
  const [uploadedFile, setUploadedFile] = useState<UploadedFile | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isAdmin, setIsAdmin] = useState(false);
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [uploadType, setUploadType] = useState<"folder" | "zip">("folder");
  const [showLoginModal, setShowLoginModal] = useState(false);


  // Fetch existing file on mount
  useEffect(() => {
    const fetchFile = async () => {
      try {
        const res = await fetch("/api/file");
        const data = await res.json();
        if (data.file) {
          setUploadedFile(data.file);
        }
      } catch (error) {
        console.error("Error fetching file:", error);
      } finally {
        setIsLoading(false);
      }
    };
    fetchFile();
  }, []);

  const handleAdminLogin = () => {
    if (password === ADMIN_PASSWORD) {
      setIsAdmin(true);
      setPasswordError("");
      setShowLoginModal(false);
    } else {
      setPasswordError("Incorrect password");
    }
  };

  const handleFolderUpload = useCallback(async (files: FileList | File[]) => {
    if (files.length === 0) return;

    setIsUploading(true);
    setUploadProgress(0);
    setUploadError("");

    let progressInterval: NodeJS.Timeout | null = null;
    let uploadProgressInterval: NodeJS.Timeout | null = null;

    try {
      // Start a continuous progress interval that keeps moving until complete
      let currentProgress = 0;
      progressInterval = setInterval(() => {
        if (currentProgress < 95) {
          currentProgress += 1;
          setUploadProgress(currentProgress);
        }
      }, 500);

      // Calculate total size of all files
      let totalSize = 0;
      for (let i = 0; i < files.length; i++) {
        totalSize += files[i].size;
      }

      // Check maximum size requirement
      if (totalSize > MAX_SIZE_BYTES) {
        setUploadError(`File/Folder must be under ${MAX_SIZE_MB}MB. Current size: ${formatBytes(totalSize)}`);
        setIsUploading(false);
        if (progressInterval) clearInterval(progressInterval);
        return;
      }

      let zipBlob: Blob;
      let fileName: string;

      const isZipUpload = uploadType === "zip" || (files.length === 1 && (files[0].name.toLowerCase().endsWith('.zip') || (files[0].type && files[0].type.includes('zip'))));

      if (isZipUpload) {
        zipBlob = files[0];
        fileName = files[0].name;
      } else {
        // Create ZIP from folder
        const zip = new JSZip();
        
        // Phase 1: Reading files
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const path = file.webkitRelativePath || file.name;
          const arrayBuffer = await file.arrayBuffer();
          zip.file(path, arrayBuffer);
        }

        // Phase 2: Generating ZIP
        zipBlob = await zip.generateAsync(
          { type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } }
        );
        fileName = `${files[0].webkitRelativePath.split("/")[0] || "download"}.zip`;
      }

      // Stop Phase 1 & 2 progress interval
      if (progressInterval) {
        clearInterval(progressInterval);
        progressInterval = null;
      }

      // Phase 3: Uploading to server (70-100%)
      setUploadProgress(70);

      const formData = new FormData();
      formData.append("file", zipBlob, fileName);
      formData.append("password", ADMIN_PASSWORD);

      // Use interval for upload progress since XHR progress can be unreliable
      let uploadProgressValue = 70;
      uploadProgressInterval = setInterval(() => {
        if (uploadProgressValue < 95) {
          uploadProgressValue += 1;
          setUploadProgress(uploadProgressValue);
        }
      }, 300);

      let data: { name: string; size: number; url: string };
      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });

      if (uploadProgressInterval) {
        clearInterval(uploadProgressInterval);
        uploadProgressInterval = null;
      }

      if (!res.ok) {
        let errorMessage = "Upload failed";
        try {
          const error = await res.json();
          errorMessage = error.error || errorMessage;
        } catch (_) {
          if (res.status === 413) {
            errorMessage = "Upload failed: File is too large for the Vercel Hobby serverless limit (4.5MB). To upload up to 550MB, you must deploy this app on Render, Railway, or a VPS instead of Vercel serverless.";
          } else if (res.status === 504) {
            errorMessage = "Upload failed: Vercel serverless request timed out (10s limit). For larger files, please host this app on a VPS, Render, or Railway.";
          } else {
            errorMessage = `Upload failed (Status ${res.status}): ${res.statusText || "Unknown server error"}`;
          }
        }
        throw new Error(errorMessage);
      }

      data = await res.json();
      
      setUploadedFile({
        name: data.name || fileName,
        size: data.size || zipBlob.size,
        url: data.url,
      });
      
      setUploadProgress(100);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Failed to process upload. Please try again.");
      console.error(error);
    } finally {
      setIsUploading(false);
      if (progressInterval) clearInterval(progressInterval);
      if (uploadProgressInterval) clearInterval(uploadProgressInterval);
    }
  }, [uploadType]);

  const handleDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDragging(false);

      const items = e.dataTransfer.items;
      if (!items || items.length === 0) return;

      const files: File[] = [];

      if (uploadType === "zip") {
        for (let i = 0; i < e.dataTransfer.files.length; i++) {
          const file = e.dataTransfer.files[i];
          if (file.name.toLowerCase().endsWith('.zip') || (file.type && file.type.includes('zip'))) {
            files.push(file);
          }
        }
        if (files.length > 0) {
          await handleFolderUpload(files);
        } else {
          setUploadError("Please drop a valid .zip file.");
        }
        return;
      }

      // Handle dropped folder
      const traverseFileTree = async (item: FileSystemEntry, path = ""): Promise<void> => {
        return new Promise((resolve) => {
          if (item.isFile) {
            (item as FileSystemFileEntry).file((file) => {
              // Create a new file with the full path
              const newFile = new File([file], file.name, { type: file.type });
              Object.defineProperty(newFile, 'webkitRelativePath', {
                value: path + file.name,
                writable: false
              });
              files.push(newFile);
              resolve();
            });
          } else if (item.isDirectory) {
            const dirReader = (item as FileSystemDirectoryEntry).createReader();
            dirReader.readEntries(async (entries) => {
              for (const entry of entries) {
                await traverseFileTree(entry, path + item.name + "/");
              }
              resolve();
            });
          }
        });
      };

      for (let i = 0; i < items.length; i++) {
        const item = items[i].webkitGetAsEntry();
        if (item) {
          await traverseFileTree(item);
        }
      }

      if (files.length > 0) {
        await handleFolderUpload(files);
      }
    },
    [handleFolderUpload, uploadType]
  );

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleFileSelect = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.files && e.target.files.length > 0) {
        await handleFolderUpload(e.target.files);
      }
    },
    [handleFolderUpload]
  );

  const formatBytes = (bytes: number) => {

    if (bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  };

  const clearFile = async () => {
    try {
      const res = await fetch("/api/file", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: ADMIN_PASSWORD }),
      });

      if (res.ok) {
        setUploadedFile(null);
        setUploadError("");
      }
    } catch (error) {
      console.error("Error deleting file:", error);
    }
  };

  const downloadFile = () => {
    if (!uploadedFile) return;
    
    const link = document.createElement("a");
    link.href = uploadedFile.url;
    link.download = uploadedFile.name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleLogout = () => {
    setIsAdmin(false);
    setPassword("");
  };

  if (isLoading) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center">
        <SpinnerIcon className="h-8 w-8 text-primary animate-spin" />
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-background">
      {/* Header */}
      <header className="border-b border-border">
        <div className="mx-auto max-w-6xl px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FolderIcon className="h-6 w-6 text-primary" />
              <span className="font-semibold text-foreground">FileShare</span>
            </div>
            {isAdmin ? (
              <Button variant="ghost" size="sm" onClick={handleLogout}>
                Logout
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setShowLoginModal(true)}>
                Admin Login
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <section className="mx-auto max-w-6xl px-6 py-16 md:py-24">
        <div className="text-center mb-12">
          <h1 className="text-4xl md:text-5xl font-bold text-foreground mb-4 text-balance">
            Download Files
          </h1>
          <p className="text-lg text-muted-foreground max-w-2xl mx-auto text-pretty">
            {isAdmin 
              ? `Upload a folder (max ${MAX_SIZE_MB}MB) to share with visitors.` 
              : "Download the shared file below."}
          </p>
        </div>

        <div className="max-w-3xl mx-auto">
          {/* Admin Login */}
          {!isAdmin && !uploadedFile && (
            <Card className="bg-card border-border">
              <CardContent className="p-8">
                <div className="flex flex-col items-center text-center">
                  <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center mb-6">
                    <ZipIcon className="h-8 w-8 text-muted-foreground" />
                  </div>
                  <h2 className="text-xl font-semibold text-foreground mb-2">
                    No file available
                  </h2>
                  <p className="text-muted-foreground mb-6">
                    Check back later or login as admin to upload a folder.
                  </p>
                  
                  <div className="w-full max-w-xs space-y-3">
                    <Input
                      type="password"
                      placeholder="Admin password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setPasswordError("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleAdminLogin();
                      }}
                      className="text-center"
                    />
                    {passwordError && (
                      <p className="text-sm text-destructive">{passwordError}</p>
                    )}
                    <Button onClick={handleAdminLogin} className="w-full">
                      <LockIcon className="h-4 w-4 mr-2" />
                      Admin Login
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Admin Upload Area */}
          {isAdmin && (
            <div className="space-y-4">
              {/* Upload Type Switcher */}
              <div className="flex justify-center">
                <div className="bg-muted p-1 rounded-lg flex items-center gap-1">
                  <Button
                    type="button"
                    variant={uploadType === "folder" ? "default" : "ghost"}
                    size="sm"
                    onClick={() => {
                      setUploadType("folder");
                      setUploadError("");
                    }}
                    className="rounded-md animate-fade-in"
                  >
                    Upload Folder
                  </Button>
                  <Button
                    type="button"
                    variant={uploadType === "zip" ? "default" : "ghost"}
                    size="sm"
                    onClick={() => {
                      setUploadType("zip");
                      setUploadError("");
                    }}
                    className="rounded-md animate-fade-in"
                  >
                    Upload ZIP File
                  </Button>
                </div>
              </div>

              <div
                onDrop={handleDrop}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                className={`
                  relative border-2 border-dashed rounded-xl p-12 text-center transition-all duration-200
                  ${
                    isDragging
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-primary/50 hover:bg-card/50"
                  }
                `}
              >
                {uploadType === "folder" ? (
                  <input
                    type="file"
                    id="folder-input"
                    // @ts-expect-error - webkitdirectory is a non-standard attribute
                    webkitdirectory=""
                    directory=""
                    multiple
                    onChange={handleFileSelect}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    disabled={isUploading}
                  />
                ) : (
                  <input
                    type="file"
                    id="zip-input"
                    accept=".zip"
                    onChange={handleFileSelect}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    disabled={isUploading}
                  />
                )}
                <div className="flex flex-col items-center gap-4">
                  <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center">
                    {isUploading ? (
                      <SpinnerIcon className="h-8 w-8 text-primary animate-spin" />
                    ) : (
                      <UploadIcon className="h-8 w-8 text-primary" />
                    )}
                  </div>
                  <div>
                    {isUploading ? (
                      <>
                        <p className="text-lg font-medium text-foreground mb-1">
                          {uploadType === "zip" ? "Uploading ZIP file..." : "Processing folder..."}
                        </p>
                        <p className="text-sm text-muted-foreground mb-3">
                          {uploadType === "zip"
                            ? `Uploading to server: ${uploadProgress}%`
                            : `${uploadProgress < 70 ? "Creating ZIP file" : "Uploading to server"}: ${uploadProgress}%`
                          }
                        </p>
                        <div className="w-64 h-2 bg-muted rounded-full overflow-hidden mx-auto">
                          <div 
                            className="h-full bg-primary transition-all duration-300"
                            style={{ width: `${uploadProgress}%` }}
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="text-lg font-medium text-foreground mb-1">
                          {uploadType === "zip"
                            ? "Drop a ZIP file here or click to browse"
                            : "Drop a folder here or click to browse"
                          }
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {uploadType === "zip"
                            ? `Maximum file size: ${MAX_SIZE_MB}MB. Direct upload.`
                            : `Maximum folder size: ${MAX_SIZE_MB}MB. Will be zipped automatically.`
                          }
                        </p>
                      </>
                    )}
                  </div>
                </div>
              </div>

              
              {uploadError && (
                <div className="p-4 bg-destructive/10 border border-destructive/20 rounded-lg">
                  <p className="text-sm text-destructive text-center">{uploadError}</p>
                </div>
              )}
            </div>
          )}

          {/* Download Card (visible to everyone when file exists) */}
          {uploadedFile && (
            <Card className="bg-card border-border">
              <CardContent className="p-8">
                <div className="flex flex-col items-center text-center">
                  <div className="w-20 h-20 rounded-full bg-primary/10 flex items-center justify-center mb-6">
                    <ZipIcon className="h-10 w-10 text-primary" />
                  </div>
                  
                  <h2 className="text-2xl font-bold text-foreground mb-2">
                    {uploadedFile.name}
                  </h2>
                  <p className="text-muted-foreground mb-6">
                    {formatBytes(uploadedFile.size)}
                  </p>

                  <div className="flex flex-col sm:flex-row gap-3 w-full max-w-sm">
                    <Button
                      onClick={downloadFile}
                      className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground"
                      size="lg"
                    >
                      <DownloadIcon className="h-4 w-4 mr-2" />
                      Download
                    </Button>
                    {isAdmin && (
                      <Button
                        variant="outline"
                        onClick={clearFile}
                        className="flex-1"
                        size="lg"
                      >
                        Remove File
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-border mt-auto">
        <div className="mx-auto max-w-6xl px-6 py-8">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <FolderIcon className="h-5 w-5 text-primary" />
              <span className="text-sm text-muted-foreground">FileShare</span>
            </div>
            <p className="text-sm text-muted-foreground">
              Simple file sharing
            </p>
          </div>
        </div>
      </footer>

      {/* Glassmorphic Admin Login Modal */}
      {showLoginModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm transition-all duration-300">
          <div className="relative w-full max-w-md bg-card/95 border border-border p-8 rounded-2xl shadow-2xl scale-100 transition-all duration-300">
            <button 
              onClick={() => {
                setShowLoginModal(false);
                setPasswordError("");
              }}
              className="absolute top-4 right-4 text-muted-foreground hover:text-foreground transition-colors p-1 rounded-full hover:bg-muted"
            >
              <CloseIcon className="h-5 w-5" />
            </button>
            
            <div className="flex flex-col items-center text-center mt-2">
              <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center mb-4">
                <LockIcon className="h-7 w-7 text-primary" />
              </div>
              <h3 className="text-2xl font-bold text-foreground mb-1">
                Admin Access
              </h3>
              <p className="text-sm text-muted-foreground mb-6">
                Enter the administrator password to manage files.
              </p>
              
              <div className="w-full space-y-4">
                <Input
                  type="password"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setPasswordError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleAdminLogin();
                  }}
                  className="text-center text-lg py-5"
                  autoFocus
                />
                {passwordError && (
                  <p className="text-sm text-destructive">{passwordError}</p>
                )}
                <Button 
                  onClick={handleAdminLogin} 
                  className="w-full text-base py-5"
                >
                  Confirm Login
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

// Icons
function FolderIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    </svg>
  );
}

function UploadIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" x2="12" y1="3" y2="15" />
    </svg>
  );
}

function DownloadIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" x2="12" y1="15" y2="3" />
    </svg>
  );
}

function ZipIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <path d="M10 12v6" />
      <path d="M14 12v6" />
      <path d="M10 12h4" />
      <path d="M10 15h4" />
    </svg>
  );
}

function LockIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function SpinnerIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}

function CloseIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}
