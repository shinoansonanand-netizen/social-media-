import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Plus, Send, Sparkles, X, Loader2 } from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/firebase';
import {
  appendConversationMessage,
  createConversation,
  listConversationMessages,
  listConversations,
} from '../lib/firestoreService';
import type {
  AIConversation,
  AIConversationMessage,
  Business,
  Campaign,
  Competitor,
  SocialAccount,
  SocialPost,
} from '../types';
import { DATA_SOURCE_LABELS } from '../types';

const SUGGESTED_PROMPTS = [
  'Analyze my last 30 days of performance',
  'How can I grow my Instagram account?',
  'Why did my engagement decrease?',
  'Give me 10 Reel ideas for my business',
  'How can I convert profile visits into customers?',
  'What are my biggest social media weaknesses?',
];

interface AIChatDrawerProps {
  open: boolean;
  onClose: () => void;
  user: User;
  business: Business;
  accounts: SocialAccount[];
  posts: SocialPost[];
  competitors: Competitor[];
  campaigns: Campaign[];
  metricsSummary: Record<string, unknown>;
}

export function AIChatDrawer({
  open,
  onClose,
  user,
  business,
  accounts,
  posts,
  competitors,
  campaigns,
  metricsSummary,
}: AIChatDrawerProps) {
  const [conversations, setConversations] = useState<AIConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AIConversationMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || !business.id) return;
    let active = true;
    setLoadingHistory(true);
    listConversations(business.id)
      .then((convs) => {
        if (!active) return;
        setConversations(convs);
        if (convs.length > 0) {
          setActiveConvId((prev) => prev || convs[0].id);
        } else {
          setActiveConvId(null);
          setMessages([]);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load chat history');
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [open, business.id]);

  useEffect(() => {
    if (!open || !business.id || !activeConvId) return;
    let active = true;
    listConversationMessages(business.id, activeConvId)
      .then((msgs) => {
        if (active) setMessages(msgs);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load messages');
      });
    return () => {
      active = false;
    };
  }, [open, business.id, activeConvId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  if (!open) return null;

  const handleNewChat = async () => {
    setError(null);
    const conv = await createConversation(
      business.id,
      user.uid,
      `Strategy Chat — ${new Date().toLocaleDateString()}`,
    );
    setConversations((prev) => [conv, ...prev]);
    setActiveConvId(conv.id);
    setMessages([]);
  };

  const handleSend = async (promptText?: string) => {
    const text = (promptText ?? input).trim();
    if (!text || sending) return;
    setError(null);
    setInput('');
    setSending(true);

    try {
      let convId = activeConvId;
      if (!convId) {
        const conv = await createConversation(business.id, user.uid, text.slice(0, 60));
        setConversations((prev) => [conv, ...prev]);
        setActiveConvId(conv.id);
        convId = conv.id;
      }

      const userMsg = await appendConversationMessage(business.id, convId, {
        role: 'user',
        content: text,
        ownerId: user.uid,
      });
      const updatedMessages = [...messages, userMsg];
      setMessages(updatedMessages);

      const dataSourcesSummary =
        Array.from(new Set(accounts.map((a) => DATA_SOURCE_LABELS[a.dataSource]))).join(', ') ||
        'No connected accounts yet';

      const contextSnapshot = {
        demoMode: business.demoMode,
        dataSourcesSummary,
        accountCount: accounts.length,
        accounts: accounts.map((a) => ({
          platform: a.platform,
          username: a.username,
          followers: a.followers,
          dataSource: DATA_SOURCE_LABELS[a.dataSource],
        })),
        metricsSummary,
        postCount: posts.length,
        topPosts: [...posts]
          .sort((a, b) => b.engagementRate - a.engagementRate)
          .slice(0, 3)
          .map((p) => ({
            title: p.title,
            platform: p.platform,
            format: p.format,
            engagementRate: p.engagementRate,
            reach: p.reach,
          })),
        competitorCount: competitors.length,
        competitors: competitors.slice(0, 4).map((c) => ({
          name: c.businessName,
          platform: c.platform,
          followers: c.followers,
          postingFrequencyPerWeek: c.postingFrequencyPerWeek,
        })),
        activeCampaigns: campaigns.slice(0, 4).map((c) => ({
          name: c.name,
          status: c.status,
          reach: c.reach,
          leads: c.leads,
        })),
      };

      const resp = await authFetch('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          business: {
            id: business.id,
            name: business.name,
            category: business.category,
            location: business.location,
            targetAudience: business.targetAudience,
            brandTone: business.brandTone,
            demoMode: business.demoMode,
          },
          contextSnapshot,
          history: updatedMessages.slice(-8).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          message: text,
        }),
      });

      const data = (await resp.json()) as {
        reply?: string;
        dataContextSummary?: string;
        error?: string;
      };

      if (!resp.ok || !data.reply) {
        throw new Error(data.error || 'Failed to get AI reply');
      }

      const aiMsg = await appendConversationMessage(business.id, convId, {
        role: 'assistant',
        content: data.reply,
        dataContextSummary: data.dataContextSummary,
        ownerId: user.uid,
      });
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send message');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]">
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col">
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                AI Social Media Advisor
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              Grounded in {business.name} · {accounts.length} accounts ·{' '}
              {business.demoMode ? 'Demo Sample Mode' : 'Live Workspace'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Chat
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI assistant"
              className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Thread Switcher */}
        {conversations.length > 0 && (
          <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
            {conversations.slice(0, 6).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setActiveConvId(c.id)}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 max-w-[180px] truncate ${
                  activeConvId === c.id
                    ? 'bg-violet-600 text-white font-medium'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {c.title}
              </button>
            ))}
          </div>
        )}

        {/* Messages Viewport */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loadingHistory ? (
            <div className="flex items-center justify-center py-12 text-xs text-slate-500 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading conversation history...
            </div>
          ) : messages.length === 0 ? (
            <div className="py-6">
              <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm mb-2">
                <MessageSquare className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                Ask anything about {business.name}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-5">
                Responses use your connected accounts, posts, competitors, and active campaigns in
                this workspace. Choose a starter prompt or ask a custom question below.
              </p>
              <div className="grid gap-2">
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => handleSend(prompt)}
                    className="text-left px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/70 rounded-lg transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-violet-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700/70'
                  }`}
                >
                  {msg.content}
                </div>
                {msg.dataContextSummary && (
                  <span className="mt-1 text-[11px] text-slate-400">
                    Context: {msg.dataContextSummary}
                  </span>
                )}
              </div>
            ))
          )}

          {sending && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 py-2">
              <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
              Analyzing workspace metrics with Gemini...
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Input Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask how to grow reach, improve hooks, or plan a campaign..."
            className="flex-1 px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="inline-flex items-center justify-center p-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50 transition-colors"
            aria-label="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
