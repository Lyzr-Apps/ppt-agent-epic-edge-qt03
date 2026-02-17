'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { callAIAgent } from '@/lib/aiAgent'
import { uploadAndTrainDocument, getDocuments, deleteDocuments, type RAGDocument } from '@/lib/ragKnowledgeBase'
import parseLLMJson from '@/lib/jsonParser'
import { cn } from '@/lib/utils'
import { useLyzrAgentEvents } from '@/lib/lyzrAgentEvents'
import { AgentActivityPanel } from '@/components/AgentActivityPanel'
import { FiSend, FiUpload, FiFile, FiTrash2, FiX, FiChevronLeft, FiChevronRight, FiInfo, FiMessageSquare, FiDatabase, FiLoader, FiMenu, FiCheck, FiAlertCircle } from 'react-icons/fi'

// --- Constants ---
const AGENT_ID = '69941901dae2436d2638a6b4'
const RAG_ID = '699418f07049059138dd15df'

// --- TypeScript Interfaces ---
interface Citation {
  slide_number?: number | string
  file_name?: string
  excerpt?: string
}

interface AgentParsedResponse {
  answer?: string
  citations?: Citation[]
  found_in_kb?: boolean
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  citations: Citation[]
  foundInKb: boolean
  timestamp: number
  error?: string
}

interface KBFile {
  name: string
  status: 'uploading' | 'processing' | 'ready' | 'error'
  errorMsg?: string
}

// --- Suggested prompts ---
const SUGGESTED_PROMPTS = [
  'What are the key findings?',
  'Summarize the main topics',
  'What data is presented?',
  'List the conclusions',
]

// --- Sample data ---
const SAMPLE_MESSAGES: ChatMessage[] = [
  {
    id: 'sample-1',
    role: 'user',
    content: 'What are the key findings in Q4 revenue?',
    citations: [],
    foundInKb: true,
    timestamp: Date.now() - 60000,
  },
  {
    id: 'sample-2',
    role: 'assistant',
    content: 'Based on the Q4 Revenue Report, the key findings include:\n\n**Revenue Growth**: Total revenue increased by 23% year-over-year, reaching $48.2M in Q4 2024.\n\n**Regional Performance**: The North American market led growth with a 31% increase, while EMEA showed steady 15% growth.\n\n**Product Lines**: The SaaS subscription model accounted for 67% of total revenue, up from 52% in Q4 2023.\n\n**Customer Acquisition**: Net new customers grew by 18%, with enterprise segment showing particular strength at 27% growth.',
    citations: [
      { slide_number: 3, file_name: 'Q4_Revenue_Report.pptx', excerpt: 'Total revenue reached $48.2M, representing 23% YoY growth driven by SaaS subscriptions.' },
      { slide_number: 7, file_name: 'Q4_Revenue_Report.pptx', excerpt: 'North America led with 31% growth; EMEA at 15%; APAC at 12% growth rate.' },
      { slide_number: 12, file_name: 'Q4_Revenue_Report.pptx', excerpt: 'Enterprise segment customer acquisition up 27%, mid-market up 14%.' },
    ],
    foundInKb: true,
    timestamp: Date.now() - 55000,
  },
  {
    id: 'sample-3',
    role: 'user',
    content: 'What about the marketing strategy?',
    citations: [],
    foundInKb: true,
    timestamp: Date.now() - 40000,
  },
  {
    id: 'sample-4',
    role: 'assistant',
    content: 'The marketing strategy outlined in the presentation focuses on three pillars:\n\n**Digital-First Approach**: Shifting 70% of marketing budget to digital channels including content marketing, SEO, and paid social.\n\n**Account-Based Marketing**: Targeting top 200 enterprise accounts with personalized campaigns and dedicated sales engineering support.\n\n**Brand Awareness**: Launching a new brand campaign in Q1 2025 to increase market visibility in the mid-market segment.',
    citations: [
      { slide_number: 15, file_name: 'Marketing_Strategy_2025.pptx', excerpt: 'Digital-first: 70% budget allocation to digital channels for maximum ROI.' },
      { slide_number: 18, file_name: 'Marketing_Strategy_2025.pptx', excerpt: 'ABM targeting top 200 enterprise accounts with personalized outreach.' },
    ],
    foundInKb: true,
    timestamp: Date.now() - 35000,
  },
]

const SAMPLE_FILES: KBFile[] = [
  { name: 'Q4_Revenue_Report.pptx', status: 'ready' },
  { name: 'Marketing_Strategy_2025.pptx', status: 'ready' },
  { name: 'Product_Roadmap.pdf', status: 'ready' },
]

// --- Markdown Renderer ---
function formatInline(text: string) {
  const parts = text.split(/\*\*(.*?)\*\*/g)
  if (parts.length === 1) return text
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <strong key={i} className="font-semibold text-foreground">
        {part}
      </strong>
    ) : (
      part
    )
  )
}

function renderMarkdown(text: string) {
  if (!text) return null
  return (
    <div className="space-y-1.5">
      {text.split('\n').map((line, i) => {
        if (line.startsWith('### '))
          return (
            <h4 key={i} className="font-semibold text-sm mt-3 mb-1 text-foreground">
              {line.slice(4)}
            </h4>
          )
        if (line.startsWith('## '))
          return (
            <h3 key={i} className="font-semibold text-base mt-3 mb-1 text-foreground">
              {line.slice(3)}
            </h3>
          )
        if (line.startsWith('# '))
          return (
            <h2 key={i} className="font-bold text-lg mt-4 mb-2 text-foreground">
              {line.slice(2)}
            </h2>
          )
        if (line.startsWith('- ') || line.startsWith('* '))
          return (
            <li key={i} className="ml-4 list-disc text-sm text-muted-foreground">
              {formatInline(line.slice(2))}
            </li>
          )
        if (/^\d+\.\s/.test(line))
          return (
            <li key={i} className="ml-4 list-decimal text-sm text-muted-foreground">
              {formatInline(line.replace(/^\d+\.\s/, ''))}
            </li>
          )
        if (!line.trim()) return <div key={i} className="h-1" />
        return (
          <p key={i} className="text-sm text-muted-foreground leading-relaxed">
            {formatInline(line)}
          </p>
        )
      })}
    </div>
  )
}

// --- Citation Card Component ---
function CitationCard({
  citation,
  index,
  onClick,
}: {
  citation: Citation
  index: number
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className="flex-shrink-0 w-56 p-3 rounded-lg bg-secondary border border-border hover:border-accent transition-all duration-200 text-left group"
    >
      <div className="flex items-center gap-2 mb-1.5">
        <span className="inline-flex items-center justify-center w-6 h-6 rounded text-xs font-semibold bg-accent text-accent-foreground">
          {citation?.slide_number ?? index + 1}
        </span>
        <span className="text-xs text-muted-foreground truncate flex-1">
          {citation?.file_name ?? 'Unknown file'}
        </span>
      </div>
      <p className="text-xs text-muted-foreground line-clamp-2 group-hover:text-foreground transition-colors">
        {citation?.excerpt ?? 'No excerpt available'}
      </p>
    </button>
  )
}

// --- Citation Modal ---
function CitationModal({
  citations,
  activeIndex,
  onClose,
  onPrev,
  onNext,
}: {
  citations: Citation[]
  activeIndex: number
  onClose: () => void
  onPrev: () => void
  onNext: () => void
}) {
  const safeCitations = Array.isArray(citations) ? citations : []
  const current = safeCitations[activeIndex]
  if (!current) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div
        className="relative w-full max-w-lg bg-card border border-border rounded-xl shadow-2xl p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg hover:bg-secondary transition-colors text-muted-foreground hover:text-foreground"
        >
          <FiX className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <span className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-base font-bold bg-accent text-accent-foreground">
            {current?.slide_number ?? activeIndex + 1}
          </span>
          <div>
            <p className="text-xs text-muted-foreground uppercase tracking-wider">Source</p>
            <p className="text-sm font-medium text-foreground">{current?.file_name ?? 'Unknown file'}</p>
          </div>
        </div>

        <div className="p-4 rounded-lg bg-secondary border border-border">
          <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-wrap">
            {current?.excerpt ?? 'No excerpt available'}
          </p>
        </div>

        {safeCitations.length > 1 && (
          <div className="flex items-center justify-between mt-5">
            <button
              onClick={onPrev}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            >
              <FiChevronLeft className="w-4 h-4" />
              Previous
            </button>
            <span className="text-xs text-muted-foreground">
              {activeIndex + 1} of {safeCitations.length}
            </span>
            <button
              onClick={onNext}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            >
              Next
              <FiChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// --- Typing Indicator ---
function TypingIndicator() {
  return (
    <div className="flex items-center gap-1 px-4 py-3">
      <div className="flex gap-1">
        <span className="w-2 h-2 rounded-full bg-muted-foreground/40 animate-bounce" style={{ animationDelay: '0ms' }} />
        <span className="w-2 h-2 rounded-full bg-muted-foreground/40 animate-bounce" style={{ animationDelay: '150ms' }} />
        <span className="w-2 h-2 rounded-full bg-muted-foreground/40 animate-bounce" style={{ animationDelay: '300ms' }} />
      </div>
      <span className="text-xs text-muted-foreground ml-2">Thinking...</span>
    </div>
  )
}

// --- Loading Skeleton ---
function MessageSkeleton() {
  return (
    <div className="flex gap-3 max-w-2xl">
      <div className="w-8 h-8 rounded-full bg-muted animate-pulse flex-shrink-0" />
      <div className="flex-1 space-y-2">
        <div className="h-4 bg-muted animate-pulse rounded w-3/4" />
        <div className="h-4 bg-muted animate-pulse rounded w-1/2" />
        <div className="h-4 bg-muted animate-pulse rounded w-5/6" />
        <div className="flex gap-2 mt-3">
          <div className="h-16 w-48 bg-muted animate-pulse rounded-lg" />
          <div className="h-16 w-48 bg-muted animate-pulse rounded-lg" />
        </div>
      </div>
    </div>
  )
}

// --- Agent Info Bar ---
function AgentInfoBar({ activeAgentId }: { activeAgentId: string | null }) {
  return (
    <div className="p-3 border-t border-border bg-card">
      <div className="flex items-center gap-2">
        <FiDatabase className="w-3.5 h-3.5 text-accent" />
        <span className="text-xs text-muted-foreground">Powered by</span>
        <span className="text-xs font-medium text-foreground">Knowledge Q&A Agent</span>
        <div className={cn('w-1.5 h-1.5 rounded-full ml-auto', activeAgentId ? 'bg-green-500 animate-pulse' : 'bg-muted-foreground/40')} />
      </div>
    </div>
  )
}

// ==========================================================
// MAIN PAGE COMPONENT
// ==========================================================
export default function Page() {
  // --- Session ---
  const [sessionId] = useState(() => {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID()
    }
    return `session-${Date.now()}-${Math.random().toString(36).slice(2)}`
  })

  // --- Chat State ---
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [inputValue, setInputValue] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)

  // --- KB State ---
  const [kbFiles, setKbFiles] = useState<KBFile[]>([])
  const [kbDocuments, setKbDocuments] = useState<RAGDocument[]>([])
  const [isLoadingDocs, setIsLoadingDocs] = useState(false)
  const [kbError, setKbError] = useState<string | null>(null)
  const [isDragOver, setIsDragOver] = useState(false)

  // --- UI State ---
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sampleDataOn, setSampleDataOn] = useState(false)
  const [showActivityPanel, setShowActivityPanel] = useState(false)

  // --- Modal State ---
  const [modalCitations, setModalCitations] = useState<Citation[]>([])
  const [modalIndex, setModalIndex] = useState(0)
  const [modalOpen, setModalOpen] = useState(false)

  // --- Refs ---
  const chatEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // --- Agent Activity Monitoring ---
  const agentActivity = useLyzrAgentEvents(sessionId)

  // --- Active agent tracking ---
  const [activeAgentId, setActiveAgentId] = useState<string | null>(null)

  // --- Auto-scroll ---
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isLoading])

  // --- Load KB documents on mount ---
  useEffect(() => {
    loadDocuments()
  }, [])

  // --- Keyboard escape for modal ---
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modalOpen) {
        setModalOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [modalOpen])

  // --- Load KB Documents ---
  const loadDocuments = useCallback(async () => {
    setIsLoadingDocs(true)
    setKbError(null)
    try {
      const result = await getDocuments(RAG_ID)
      if (result.success && Array.isArray(result.documents)) {
        setKbDocuments(result.documents)
      } else {
        setKbError(result.error ?? 'Failed to load documents')
      }
    } catch {
      setKbError('Network error loading documents')
    }
    setIsLoadingDocs(false)
  }, [])

  // --- Handle File Upload ---
  const handleFileUpload = useCallback(async (files: FileList | File[]) => {
    const fileArray = Array.from(files)
    for (const file of fileArray) {
      const fileName = file.name
      setKbFiles((prev) => [...prev, { name: fileName, status: 'uploading' }])

      try {
        setKbFiles((prev) =>
          prev.map((f) => (f.name === fileName ? { ...f, status: 'processing' } : f))
        )
        const result = await uploadAndTrainDocument(RAG_ID, file)
        if (result.success) {
          setKbFiles((prev) =>
            prev.map((f) => (f.name === fileName ? { ...f, status: 'ready' } : f))
          )
          await loadDocuments()
        } else {
          setKbFiles((prev) =>
            prev.map((f) =>
              f.name === fileName ? { ...f, status: 'error', errorMsg: result.error ?? 'Upload failed' } : f
            )
          )
        }
      } catch {
        setKbFiles((prev) =>
          prev.map((f) =>
            f.name === fileName ? { ...f, status: 'error', errorMsg: 'Network error' } : f
          )
        )
      }
    }
  }, [loadDocuments])

  // --- Handle Delete Document ---
  const handleDeleteDocument = useCallback(async (docName: string) => {
    try {
      const result = await deleteDocuments(RAG_ID, [docName])
      if (result.success) {
        setKbFiles((prev) => prev.filter((f) => f.name !== docName))
        await loadDocuments()
      } else {
        setKbError(result.error ?? 'Failed to delete document')
      }
    } catch {
      setKbError('Network error deleting document')
    }
  }, [loadDocuments])

  // --- Drag & Drop ---
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
  }, [])

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setIsDragOver(false)
      if (e.dataTransfer.files.length > 0) {
        handleFileUpload(e.dataTransfer.files)
      }
    },
    [handleFileUpload]
  )

  // --- Send Message ---
  const sendMessage = useCallback(
    async (text?: string) => {
      const msg = (text ?? inputValue).trim()
      if (!msg || isLoading) return

      setChatError(null)
      setInputValue('')

      const userMsg: ChatMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        content: msg,
        citations: [],
        foundInKb: true,
        timestamp: Date.now(),
      }
      setMessages((prev) => [...prev, userMsg])
      setIsLoading(true)
      setActiveAgentId(AGENT_ID)
      agentActivity.setProcessing(true)

      try {
        const result = await callAIAgent(msg, AGENT_ID, { session_id: sessionId })

        if (result.success) {
          const parsed: AgentParsedResponse = parseLLMJson(result?.response?.result || result?.response) ?? {}
          const answer = parsed?.answer ?? result?.response?.message ?? result?.response?.result?.text ?? 'No response received.'
          const citations = Array.isArray(parsed?.citations) ? parsed.citations : []
          const foundInKb = parsed?.found_in_kb !== false

          const assistantMsg: ChatMessage = {
            id: `assistant-${Date.now()}`,
            role: 'assistant',
            content: answer,
            citations,
            foundInKb,
            timestamp: Date.now(),
          }
          setMessages((prev) => [...prev, assistantMsg])
        } else {
          const errorText = result?.error ?? result?.response?.message ?? 'An error occurred'
          setChatError(errorText)
          const errorMsg: ChatMessage = {
            id: `error-${Date.now()}`,
            role: 'assistant',
            content: '',
            citations: [],
            foundInKb: false,
            timestamp: Date.now(),
            error: errorText,
          }
          setMessages((prev) => [...prev, errorMsg])
        }
      } catch {
        setChatError('Network error. Please try again.')
        const errorMsg: ChatMessage = {
          id: `error-${Date.now()}`,
          role: 'assistant',
          content: '',
          citations: [],
          foundInKb: false,
          timestamp: Date.now(),
          error: 'Network error. Please try again.',
        }
        setMessages((prev) => [...prev, errorMsg])
      }

      setIsLoading(false)
      setActiveAgentId(null)
      agentActivity.setProcessing(false)
    },
    [inputValue, isLoading, sessionId, agentActivity]
  )

  // --- Textarea auto-resize ---
  const handleTextareaChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputValue(e.target.value)
    const ta = e.target
    ta.style.height = 'auto'
    ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'
  }, [])

  // --- Enter to send ---
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        sendMessage()
      }
    },
    [sendMessage]
  )

  // --- Modal controls ---
  const openModal = useCallback((citations: Citation[], index: number) => {
    setModalCitations(citations)
    setModalIndex(index)
    setModalOpen(true)
  }, [])

  const closeModal = useCallback(() => setModalOpen(false), [])

  const prevCitation = useCallback(() => {
    setModalIndex((i) => (i <= 0 ? (modalCitations.length > 0 ? modalCitations.length - 1 : 0) : i - 1))
  }, [modalCitations.length])

  const nextCitation = useCallback(() => {
    setModalIndex((i) => (i >= modalCitations.length - 1 ? 0 : i + 1))
  }, [modalCitations.length])

  // --- Determine displayed data ---
  const displayedMessages = sampleDataOn ? SAMPLE_MESSAGES : messages
  const displayedFiles = sampleDataOn ? SAMPLE_FILES : kbFiles

  // --- Compute total files ---
  const totalFiles = kbDocuments.length + displayedFiles.filter((f) => f.status === 'ready' && !kbDocuments.some((d) => d.fileName === f.name)).length

  return (
    <div className="h-screen flex bg-background text-foreground overflow-hidden font-serif tracking-wide">
      {/* ========== SIDEBAR ========== */}
      <aside
        className={cn(
          'flex flex-col border-r border-sidebar-border bg-[hsl(var(--sidebar-background))] transition-all duration-300 ease-in-out z-30',
          sidebarOpen ? 'w-72' : 'w-0'
        )}
      >
        {sidebarOpen && (
          <div className="flex flex-col h-full w-72 overflow-hidden">
            {/* Sidebar Header */}
            <div className="flex items-center justify-between p-4 border-b border-sidebar-border">
              <div className="flex items-center gap-2">
                <FiDatabase className="w-4 h-4 text-[hsl(var(--sidebar-primary))]" />
                <h2 className="text-sm font-semibold text-[hsl(var(--sidebar-foreground))]">Knowledge Base</h2>
                <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-[hsl(var(--sidebar-accent))] text-[hsl(var(--sidebar-accent-foreground))]">
                  {totalFiles}
                </span>
              </div>
              <button
                onClick={() => setSidebarOpen(false)}
                className="p-1 rounded hover:bg-[hsl(var(--sidebar-accent))] transition-colors text-[hsl(var(--sidebar-foreground))]"
              >
                <FiChevronLeft className="w-4 h-4" />
              </button>
            </div>

            {/* Upload Dropzone */}
            <div className="p-4">
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  'border-2 border-dashed rounded-lg p-4 text-center cursor-pointer transition-all duration-200',
                  isDragOver
                    ? 'border-[hsl(var(--sidebar-primary))] bg-[hsl(var(--sidebar-primary))]/10'
                    : 'border-[hsl(var(--sidebar-border))] hover:border-[hsl(var(--sidebar-primary))]/50'
                )}
              >
                <FiUpload className="w-6 h-6 mx-auto mb-2 text-muted-foreground" />
                <p className="text-xs text-muted-foreground">
                  Drag & drop files here
                </p>
                <p className="text-[10px] text-muted-foreground/60 mt-1">
                  PDF, DOCX, TXT
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept=".pdf,.docx,.txt"
                multiple
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    handleFileUpload(e.target.files)
                    e.target.value = ''
                  }
                }}
              />
            </div>

            {/* KB Error */}
            {kbError && (
              <div className="mx-4 mb-2 p-2 rounded-lg bg-destructive/10 border border-destructive/20 flex items-start gap-2">
                <FiAlertCircle className="w-3.5 h-3.5 text-destructive mt-0.5 flex-shrink-0" />
                <p className="text-xs text-destructive">{kbError}</p>
                <button onClick={() => setKbError(null)} className="ml-auto p-0.5 text-destructive hover:text-destructive/80">
                  <FiX className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* File List */}
            <div className="flex-1 overflow-y-auto px-4 pb-2 space-y-1">
              {isLoadingDocs && displayedFiles.length === 0 && (
                <div className="flex items-center justify-center py-8">
                  <FiLoader className="w-4 h-4 animate-spin text-muted-foreground" />
                </div>
              )}

              {/* Display uploaded files tracked locally */}
              {displayedFiles.map((file) => (
                <div
                  key={file.name}
                  className="flex items-center gap-2 p-2 rounded-lg hover:bg-[hsl(var(--sidebar-accent))] group transition-colors"
                >
                  <FiFile className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                  <span className="text-xs text-[hsl(var(--sidebar-foreground))] truncate flex-1">{file.name}</span>
                  <span
                    className={cn(
                      'inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-medium flex-shrink-0',
                      file.status === 'ready' && 'bg-green-900/30 text-green-400',
                      file.status === 'processing' && 'bg-yellow-900/30 text-yellow-400',
                      file.status === 'uploading' && 'bg-blue-900/30 text-blue-400',
                      file.status === 'error' && 'bg-red-900/30 text-red-400'
                    )}
                  >
                    {file.status === 'uploading' && <FiLoader className="w-2.5 h-2.5 animate-spin mr-1" />}
                    {file.status === 'processing' && <FiLoader className="w-2.5 h-2.5 animate-spin mr-1" />}
                    {file.status === 'ready' && <FiCheck className="w-2.5 h-2.5 mr-1" />}
                    {file.status === 'error' && <FiAlertCircle className="w-2.5 h-2.5 mr-1" />}
                    {file.status}
                  </span>
                  {!sampleDataOn && (
                    <button
                      onClick={() => handleDeleteDocument(file.name)}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-muted-foreground hover:text-destructive transition-all"
                    >
                      <FiTrash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}

              {/* Display KB documents not already in kbFiles */}
              {kbDocuments
                .filter((doc) => !displayedFiles.some((f) => f.name === doc.fileName))
                .map((doc) => (
                  <div
                    key={doc.id ?? doc.fileName}
                    className="flex items-center gap-2 p-2 rounded-lg hover:bg-[hsl(var(--sidebar-accent))] group transition-colors"
                  >
                    <FiFile className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                    <span className="text-xs text-[hsl(var(--sidebar-foreground))] truncate flex-1">{doc.fileName}</span>
                    <span
                      className={cn(
                        'inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-medium flex-shrink-0',
                        doc.status === 'active' && 'bg-green-900/30 text-green-400',
                        doc.status === 'processing' && 'bg-yellow-900/30 text-yellow-400',
                        doc.status === 'failed' && 'bg-red-900/30 text-red-400',
                        !doc.status && 'bg-green-900/30 text-green-400'
                      )}
                    >
                      {doc.status === 'active' || !doc.status ? (
                        <FiCheck className="w-2.5 h-2.5 mr-1" />
                      ) : doc.status === 'processing' ? (
                        <FiLoader className="w-2.5 h-2.5 animate-spin mr-1" />
                      ) : (
                        <FiAlertCircle className="w-2.5 h-2.5 mr-1" />
                      )}
                      {doc.status ?? 'ready'}
                    </span>
                    {!sampleDataOn && (
                      <button
                        onClick={() => handleDeleteDocument(doc.fileName)}
                        className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-muted-foreground hover:text-destructive transition-all"
                      >
                        <FiTrash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}

              {displayedFiles.length === 0 && kbDocuments.length === 0 && !isLoadingDocs && (
                <div className="py-8 text-center">
                  <FiFile className="w-8 h-8 mx-auto mb-2 text-muted-foreground/30" />
                  <p className="text-xs text-muted-foreground/60">No documents yet</p>
                  <p className="text-[10px] text-muted-foreground/40 mt-1">Upload files to get started</p>
                </div>
              )}
            </div>

            {/* KB Status Footer */}
            <div className="p-3 border-t border-sidebar-border">
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-muted-foreground">
                  {totalFiles} file{totalFiles !== 1 ? 's' : ''} indexed
                </span>
                <button
                  onClick={loadDocuments}
                  disabled={isLoadingDocs}
                  className="text-[10px] text-[hsl(var(--sidebar-primary))] hover:underline disabled:opacity-50"
                >
                  {isLoadingDocs ? 'Loading...' : 'Refresh'}
                </button>
              </div>
            </div>
          </div>
        )}
      </aside>

      {/* ========== MAIN CHAT AREA ========== */}
      <main className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <header className="flex items-center justify-between px-4 py-3 border-b border-border bg-card sticky top-0 z-20">
          <div className="flex items-center gap-3">
            {!sidebarOpen && (
              <button
                onClick={() => setSidebarOpen(true)}
                className="p-1.5 rounded-lg hover:bg-secondary transition-colors text-muted-foreground"
              >
                <FiMenu className="w-4 h-4" />
              </button>
            )}
            <div>
              <h1 className="text-lg font-semibold text-foreground tracking-wide">KnowledgeSlide</h1>
              <p className="text-[10px] text-muted-foreground leading-none mt-0.5">
                Ask questions about your presentations
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* KB Status Indicator */}
            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary border border-border">
              <div className={cn('w-1.5 h-1.5 rounded-full', totalFiles > 0 ? 'bg-green-500' : 'bg-muted-foreground/40')} />
              <span className="text-[10px] text-muted-foreground">
                {totalFiles > 0 ? `${totalFiles} file${totalFiles !== 1 ? 's' : ''} ready` : 'No files'}
              </span>
            </div>

            {/* Activity Panel Toggle */}
            <button
              onClick={() => setShowActivityPanel(!showActivityPanel)}
              className={cn(
                'p-1.5 rounded-lg transition-colors text-muted-foreground',
                showActivityPanel ? 'bg-accent text-accent-foreground' : 'hover:bg-secondary'
              )}
              title="Toggle Agent Activity"
            >
              <FiInfo className="w-4 h-4" />
            </button>

            {/* Sample Data Toggle */}
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-muted-foreground hidden sm:inline">Sample Data</span>
              <button
                onClick={() => setSampleDataOn(!sampleDataOn)}
                className={cn(
                  'relative w-9 h-5 rounded-full transition-colors duration-200',
                  sampleDataOn ? 'bg-accent' : 'bg-muted'
                )}
              >
                <span
                  className={cn(
                    'absolute top-0.5 w-4 h-4 rounded-full bg-foreground transition-transform duration-200',
                    sampleDataOn ? 'translate-x-4' : 'translate-x-0.5'
                  )}
                />
              </button>
            </div>
          </div>
        </header>

        {/* Chat + Activity Panel */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Chat Column */}
          <div className="flex-1 flex flex-col min-w-0">
            {/* Messages Area */}
            <div className="flex-1 overflow-y-auto px-4 py-6">
              {displayedMessages.length === 0 && !isLoading ? (
                /* Empty State */
                <div className="flex flex-col items-center justify-center h-full max-w-md mx-auto text-center">
                  <div className="w-16 h-16 rounded-2xl bg-secondary border border-border flex items-center justify-center mb-5">
                    <FiMessageSquare className="w-7 h-7 text-accent" />
                  </div>
                  <h2 className="text-xl font-semibold text-foreground mb-2">Welcome to KnowledgeSlide</h2>
                  <p className="text-sm text-muted-foreground mb-6 leading-relaxed">
                    Upload your presentations to the Knowledge Base, then ask questions to extract insights, summaries, and data from your slides.
                  </p>
                  <div className="grid grid-cols-2 gap-2 w-full">
                    {SUGGESTED_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        onClick={() => sendMessage(prompt)}
                        className="p-3 rounded-lg bg-secondary border border-border text-xs text-muted-foreground hover:text-foreground hover:border-accent transition-all duration-200 text-left"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                /* Message List */
                <div className="max-w-3xl mx-auto space-y-5">
                  {displayedMessages.map((msg) => (
                    <div key={msg.id}>
                      {msg.role === 'user' ? (
                        /* User Message */
                        <div className="flex justify-end">
                          <div className="max-w-[80%] px-4 py-2.5 rounded-2xl rounded-br-md bg-accent text-accent-foreground">
                            <p className="text-sm leading-relaxed">{msg.content}</p>
                          </div>
                        </div>
                      ) : msg.error ? (
                        /* Error Message */
                        <div className="flex gap-3">
                          <div className="w-8 h-8 rounded-full bg-destructive/20 flex items-center justify-center flex-shrink-0">
                            <FiAlertCircle className="w-4 h-4 text-destructive" />
                          </div>
                          <div className="flex-1 max-w-[80%]">
                            <div className="px-4 py-3 rounded-2xl rounded-bl-md bg-destructive/10 border border-destructive/20">
                              <p className="text-sm text-destructive">{msg.error}</p>
                              <button
                                onClick={() => {
                                  const lastUserMsg = messages.filter((m) => m.role === 'user').pop()
                                  if (lastUserMsg) sendMessage(lastUserMsg.content)
                                }}
                                className="text-xs text-destructive/80 hover:text-destructive underline mt-1 inline-block"
                              >
                                Try again
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        /* Assistant Message */
                        <div className="flex gap-3">
                          <div className="w-8 h-8 rounded-full bg-secondary border border-border flex items-center justify-center flex-shrink-0">
                            <FiMessageSquare className="w-4 h-4 text-accent" />
                          </div>
                          <div className="flex-1 min-w-0">
                            {/* Answer */}
                            <div className="px-4 py-3 rounded-2xl rounded-bl-md bg-card border border-border">
                              {!msg.foundInKb ? (
                                <div className="flex items-start gap-2">
                                  <FiInfo className="w-4 h-4 text-muted-foreground mt-0.5 flex-shrink-0" />
                                  <div>
                                    <p className="text-xs text-muted-foreground mb-1 font-medium">Not found in Knowledge Base</p>
                                    <div className="text-sm text-muted-foreground">{renderMarkdown(msg.content)}</div>
                                  </div>
                                </div>
                              ) : (
                                renderMarkdown(msg.content)
                              )}
                            </div>

                            {/* Citations */}
                            {msg.foundInKb && Array.isArray(msg.citations) && msg.citations.length > 0 && (
                              <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1 scrollbar-thin">
                                {msg.citations.map((citation, ci) => (
                                  <CitationCard
                                    key={`${msg.id}-cite-${ci}`}
                                    citation={citation}
                                    index={ci}
                                    onClick={() => openModal(msg.citations, ci)}
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}

                  {/* Loading States */}
                  {isLoading && (
                    <div>
                      <TypingIndicator />
                      <div className="mt-2 ml-11">
                        <MessageSkeleton />
                      </div>
                    </div>
                  )}

                  {/* Chat Error (inline) */}
                  {chatError && !isLoading && (
                    <div className="flex items-center gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/20 max-w-3xl">
                      <FiAlertCircle className="w-4 h-4 text-destructive flex-shrink-0" />
                      <p className="text-xs text-destructive flex-1">{chatError}</p>
                      <button onClick={() => setChatError(null)} className="text-destructive/60 hover:text-destructive">
                        <FiX className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div ref={chatEndRef} />
                </div>
              )}
            </div>

            {/* Input Bar */}
            <div className="border-t border-border bg-card px-4 py-3">
              <div className="max-w-3xl mx-auto flex items-end gap-2">
                <div className="flex-1 relative">
                  <textarea
                    ref={textareaRef}
                    value={inputValue}
                    onChange={handleTextareaChange}
                    onKeyDown={handleKeyDown}
                    placeholder="Ask a question about your presentations..."
                    rows={1}
                    className="w-full resize-none rounded-xl bg-secondary border border-border px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent transition-colors leading-relaxed"
                    style={{ maxHeight: '160px' }}
                    disabled={isLoading}
                  />
                </div>
                <button
                  onClick={() => sendMessage()}
                  disabled={isLoading || !inputValue.trim()}
                  className={cn(
                    'p-2.5 rounded-xl transition-all duration-200 flex-shrink-0',
                    inputValue.trim() && !isLoading
                      ? 'bg-accent text-accent-foreground hover:opacity-90'
                      : 'bg-muted text-muted-foreground cursor-not-allowed'
                  )}
                >
                  {isLoading ? (
                    <FiLoader className="w-4 h-4 animate-spin" />
                  ) : (
                    <FiSend className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Agent Info */}
            <AgentInfoBar activeAgentId={activeAgentId} />
          </div>

          {/* Agent Activity Panel */}
          {showActivityPanel && (
            <div className="w-80 border-l border-border bg-card overflow-hidden hidden md:flex">
              <AgentActivityPanel
                isConnected={agentActivity.isConnected}
                events={agentActivity.events}
                thinkingEvents={agentActivity.thinkingEvents}
                lastThinkingMessage={agentActivity.lastThinkingMessage}
                activeAgentId={agentActivity.activeAgentId}
                activeAgentName={agentActivity.activeAgentName}
                isProcessing={agentActivity.isProcessing}
                className="w-full h-full rounded-none border-0 shadow-none"
              />
            </div>
          )}
        </div>
      </main>

      {/* ========== CITATION MODAL ========== */}
      {modalOpen && (
        <CitationModal
          citations={modalCitations}
          activeIndex={modalIndex}
          onClose={closeModal}
          onPrev={prevCitation}
          onNext={nextCitation}
        />
      )}

      {/* ========== MOBILE SIDEBAR OVERLAY ========== */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-20 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
    </div>
  )
}
