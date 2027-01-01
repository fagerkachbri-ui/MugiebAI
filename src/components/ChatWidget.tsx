
import { useState, useRef, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { Bot, Send, X, MessageCircle } from 'lucide-react';

interface ChatWidgetProps {
  assistantId: string;
  embedded?: boolean;
  preview?: boolean;
}

interface WidgetAssistantConfig {
  id: string;
  name: string;
  welcome_message: string | null;
  primary_color: string | null;
  direction: string | null;
}

interface WidgetMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

interface VisitorSession {
  visitor_id: string;
  visitor_token: string;
  expires_at?: number;
}

const DEFAULT_COLOR = '#0EA5E9';

function getSafeColor(value: unknown): string {
  if (
    typeof value === 'string' &&
    /^#[0-9A-Fa-f]{6}$/.test(value)
  ) {
    return value;
  }

  return DEFAULT_COLOR;
}

export default function ChatWidget({
  assistantId,
  embedded = false,
  preview = false
}: ChatWidgetProps) {
  const [assistant, setAssistant] =
    useState<WidgetAssistantConfig | null>(null);

  const [assistantError, setAssistantError] =
    useState<string | null>(null);

  const [open, setOpen] = useState(embedded);
  const [messages, setMessages] = useState<WidgetMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [conversationId, setConversationId] =
    useState<string | null>(null);

  const [visitorSession, setVisitorSession] =
    useState<VisitorSession | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // --------------------------------------------------
  // 1. Create or restore signed visitor session.
  // --------------------------------------------------

  useEffect(() => {
    let cancelled = false;

    const createSession = async (): Promise<VisitorSession> => {
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/chat`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
            Authorization:
              `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
          },
          body: JSON.stringify({
            action: 'create_visitor_session'
          }),
        },
      );

      const data = await response.json().catch(() => ({}));

      if (
        !response.ok ||
        typeof data?.visitor_id !== 'string' ||
        typeof data?.visitor_token !== 'string'
      ) {
        throw new Error(
          data?.error || 'تعذر بدء جلسة الزائر'
        );
      }

      const session: VisitorSession = {
        visitor_id: data.visitor_id,
        visitor_token: data.visitor_token,
        expires_at: data.expires_at,
      };

      try {
        localStorage.setItem(
          'majib_visitor_session',
          JSON.stringify(session)
        );
      } catch {
        // The session remains available in component state.
      }

      return session;
    };

    const initializeSession = async () => {
      try {
        const stored = localStorage.getItem(
          'majib_visitor_session'
        );

        if (stored) {
          const parsed = JSON.parse(stored) as VisitorSession;

          if (
            parsed.visitor_id &&
            parsed.visitor_token &&
            (
              !parsed.expires_at ||
              parsed.expires_at > Date.now() + 60000
            )
          ) {
            if (!cancelled) {
              setVisitorSession(parsed);
            }
            return;
          }

          localStorage.removeItem('majib_visitor_session');
        }

        const created = await createSession();

        if (!cancelled) {
          setVisitorSession(created);
        }
      } catch (error) {
        console.error(
          'Visitor session initialization failed:',
          error
        );
      }
    };

    initializeSession();

    return () => {
      cancelled = true;
    };
  }, []);

  // --------------------------------------------------
  // 2. Load safe assistant display configuration.
  //    Public mode uses anon access.
  //    Preview mode uses the authenticated Supabase session.
  // --------------------------------------------------

  useEffect(() => {
    let cancelled = false;

    const loadAssistant = async () => {
      try {
        setAssistantError(null);
        setAssistant(null);

        const { data, error } = await supabase.rpc(
          'get_assistant_widget_config',
          {
            p_assistant_id: assistantId
          }
        );

        if (error) {
          throw new Error(error.message);
        }

        const config = Array.isArray(data)
          ? data[0]
          : data;

        if (!config) {
          throw new Error(
            preview
              ? 'تعذر تحميل المعاينة. تحقق من تسجيل الدخول وملكية المساعد.'
              : 'هذا المساعد غير متاح للاستخدام العام.'
          );
        }

        if (cancelled) return;

        const safeConfig =
          config as WidgetAssistantConfig;

        setAssistant(safeConfig);

        setMessages([
          {
            id: 'welcome',
            role: 'assistant',
            content:
              safeConfig.welcome_message ||
              'مرحبًا! كيف يمكنني مساعدتك؟'
          }
        ]);
      } catch (error) {
        console.error(
          'Assistant configuration loading failed:',
          error
        );

        if (!cancelled) {
          setAssistantError(
            error instanceof Error
              ? error.message
              : 'تعذر تحميل إعدادات المساعد.'
          );
        }
      }
    };

    loadAssistant();

    return () => {
      cancelled = true;
    };
  }, [assistantId, preview]);

  // --------------------------------------------------
  // 3. Keep the latest message visible.
  // --------------------------------------------------

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop =
        scrollRef.current.scrollHeight;
    }
  }, [messages, loading]);

  useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus();
    }
  }, [open]);

  // --------------------------------------------------
  // 4. Send message.
  //    Preview requires the real owner access token.
  //    Public mode never sends preview=true.
  // --------------------------------------------------

  const sendMessage = useCallback(async () => {
    const msgText = input.trim();

    if (
      !msgText ||
      loading ||
      !visitorSession ||
      !assistant ||
      assistantError
    ) {
      return;
    }

    setLoading(true);
    setInput('');

    const userMsg: WidgetMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: msgText
    };

    setMessages(prev => [...prev, userMsg]);

    try {
      let authorizationToken =
        import.meta.env.VITE_SUPABASE_ANON_KEY;

      if (preview) {
        const {
          data: sessionData,
          error: sessionError
        } = await supabase.auth.getSession();

        if (sessionError) {
          throw new Error(
            'تعذر التحقق من جلسة تسجيل الدخول.'
          );
        }

        const accessToken =
          sessionData.session?.access_token;

        if (!accessToken) {
          throw new Error(
            'يجب تسجيل الدخول لمعاينة هذا المساعد.'
          );
        }

        authorizationToken = accessToken;
      }

      const requestBody: Record<string, unknown> = {
        assistant_id: assistantId,
        message: msgText,
        visitor_id: visitorSession.visitor_id,
        visitor_token: visitorSession.visitor_token,
        conversation_id: conversationId
      };

      if (preview) {
        requestBody.preview = true;
      }

      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/chat`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
            Authorization: `Bearer ${authorizationToken}`
          },
          body: JSON.stringify(requestBody)
        }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok || data.error) {
        throw new Error(
          typeof data.error === 'string'
            ? data.error
            : 'فشل الاتصال بالخادم'
        );
      }

      if (data.conversation_id) {
        setConversationId(data.conversation_id);
      }

      setMessages(prev => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: String(data.reply || '')
        }
      ]);
    } catch (error) {
      console.error('Chat request failed:', error);

      setMessages(prev => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          content:
            error instanceof Error
              ? error.message
              : 'عذرًا، حدث خطأ. يرجى المحاولة مرة أخرى.'
        }
      ]);
    } finally {
      setLoading(false);
    }
  }, [
    input,
    loading,
    assistantId,
    visitorSession,
    conversationId,
    assistant,
    assistantError,
    preview
  ]);

  const dir =
    assistant?.direction === 'ltr' ? 'ltr' : 'rtl';

  const primaryColor =
    getSafeColor(assistant?.primary_color);

  const inputDisabled =
    loading ||
    !visitorSession ||
    !assistant ||
    Boolean(assistantError);

  // --------------------------------------------------
  // 5. Embedded widget.
  // --------------------------------------------------

  if (embedded) {
    return (
      <div
        dir={dir}
        className="flex flex-col h-full bg-white rounded-2xl border border-slate-200 overflow-hidden"
        style={{ minHeight: '500px' }}
      >
        <div
          className="px-5 py-4 flex items-center gap-3 text-white"
          style={{ backgroundColor: primaryColor }}
        >
          <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center">
            <Bot className="w-5 h-5" />
          </div>

          <div>
            <h3 className="font-medium">
              {assistant?.name ?? 'مَجيب'}
            </h3>
            <p className="text-xs opacity-80">
              {preview ? 'معاينة المساعد' : 'مساعد ذكي'}
            </p>
          </div>
        </div>

        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto p-5 space-y-3 bg-slate-50/50"
        >
          {assistantError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 text-red-700 text-sm"
            >
              {assistantError}
            </div>
          )}

          {messages.map(m => (
            <div
              key={m.id}
              className={`flex ${
                m.role === 'user'
                  ? 'justify-end'
                  : 'justify-start'
              } animate-fade-in`}
            >
              <div
                className={`max-w-[80%] px-4 py-2.5 rounded-2xl text-sm ${
                  m.role === 'user'
                    ? 'text-white rounded-tl-sm'
                    : 'bg-white text-slate-700 border border-slate-100 rounded-tr-sm'
                }`}
                style={
                  m.role === 'user'
                    ? { backgroundColor: primaryColor }
                    : {}
                }
              >
                {m.content}
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex justify-start animate-fade-in">
              <div className="bg-white border border-slate-100 rounded-2xl rounded-tr-sm px-4 py-3 flex gap-1.5">
                <span className="typing-dot w-2 h-2 bg-slate-300 rounded-full" />
                <span className="typing-dot w-2 h-2 bg-slate-300 rounded-full" />
                <span className="typing-dot w-2 h-2 bg-slate-300 rounded-full" />
              </div>
            </div>
          )}
        </div>

        <div className="p-3 border-t border-slate-100 bg-white">
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') sendMessage();
              }}
              placeholder="اكتب رسالتك..."
              disabled={inputDisabled}
              className="flex-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent transition-all"
              style={{
                textAlign: dir === 'rtl' ? 'right' : 'left'
              }}
            />

            <button
              onClick={sendMessage}
              disabled={
                inputDisabled || !input.trim()
              }
              className="w-10 h-10 rounded-xl flex items-center justify-center text-white transition-all disabled:opacity-50 flex-shrink-0"
              style={{ backgroundColor: primaryColor }}
            >
              <Send
                className="w-4 h-4"
                style={{
                  transform:
                    dir === 'rtl' ? 'scaleX(-1)' : ''
                }}
              />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --------------------------------------------------
  // 6. Floating widget.
  // --------------------------------------------------

  return (
    <div
      dir={dir}
      className="fixed bottom-6 left-6 z-50"
      style={{ fontFamily: 'inherit' }}
    >
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="relative w-14 h-14 rounded-full shadow-xl flex items-center justify-center text-white pulse-ring transition-transform hover:scale-110"
          style={{ backgroundColor: primaryColor }}
        >
          <MessageCircle className="w-6 h-6" />
        </button>
      )}

      {open && (
        <div
          className="w-80 bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-slide-up flex flex-col"
          style={{ maxHeight: '500px' }}
        >
          <div
            className="px-4 py-3 flex items-center justify-between text-white"
            style={{ backgroundColor: primaryColor }}
          >
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 bg-white/20 rounded-lg flex items-center justify-center">
                <Bot className="w-4 h-4" />
              </div>

              <span className="font-medium text-sm">
                {assistant?.name ?? 'مَجيب'}
              </span>
            </div>

            <button
              onClick={() => setOpen(false)}
              className="p-1 hover:bg-white/20 rounded-lg transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-slate-50/50"
          >
            {assistantError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 text-red-700 text-sm"
              >
                {assistantError}
              </div>
            )}

            {messages.map(m => (
              <div
                key={m.id}
                className={`flex ${
                  m.role === 'user'
                    ? 'justify-end'
                    : 'justify-start'
                } animate-fade-in`}
              >
                <div
                  className={`max-w-[85%] px-3 py-2 rounded-2xl text-sm ${
                    m.role === 'user'
                      ? 'text-white rounded-tl-sm'
                      : 'bg-white text-slate-700 border border-slate-100 rounded-tr-sm'
                  }`}
                  style={
                    m.role === 'user'
                      ? { backgroundColor: primaryColor }
                      : {}
                  }
                >
                  {m.content}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex justify-start animate-fade-in">
                <div className="bg-white border border-slate-100 rounded-2xl rounded-tr-sm px-3 py-2.5 flex gap-1.5">
                  <span className="typing-dot w-2 h-2 bg-slate-300 rounded-full" />
                  <span className="typing-dot w-2 h-2 bg-slate-300 rounded-full" />
                  <span className="typing-dot w-2 h-2 bg-slate-300 rounded-full" />
                </div>
              </div>
            )}
          </div>

          <div className="p-2.5 border-t border-slate-100 bg-white">
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') sendMessage();
                }}
                placeholder="اكتب رسالتك..."
                disabled={inputDisabled}
                className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent transition-all"
                style={{
                  textAlign: dir === 'rtl' ? 'right' : 'left'
                }}
              />

              <button
                onClick={sendMessage}
                disabled={
                  inputDisabled || !input.trim()
                }
                className="w-9 h-9 rounded-lg flex items-center justify-center text-white transition-all disabled:opacity-50 flex-shrink-0"
                style={{ backgroundColor: primaryColor }}
              >
                <Send
                  className="w-4 h-4"
                  style={{
                    transform:
                      dir === 'rtl' ? 'scaleX(-1)' : ''
                  }}
                />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
