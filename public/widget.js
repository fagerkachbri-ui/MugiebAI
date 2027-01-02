
/**
 * مَجيب AI — Embeddable Chat Widget
 * Signed visitor session edition
 */
(function () {
  'use strict';

  var scriptTag = document.currentScript;
  if (!scriptTag) return;

  var assistantId = scriptTag.getAttribute('data-assistant');

  if (!assistantId) {
    console.error('[Majib] Missing data-assistant attribute');
    return;
  }

  // Supabase is on a different host than widget.js (Netlify).
  var supabaseUrl = (
    scriptTag.getAttribute('data-supabase-url') ||
    'https://usaxvuydgngldsnewmbo.supabase.co'
  ).replace(/\/+$/, '');

  var anonKey = scriptTag.getAttribute('data-anon-key') || '';

  // Signed visitor session issued by the chat Edge Function.
  var VISITOR_SESSION_KEY = 'majib_visitor_session_v1';
  var visitorSession = null;

  function readStoredVisitorSession() {
    try {
      var raw = localStorage.getItem(VISITOR_SESSION_KEY);
      if (!raw) return null;

      var stored = JSON.parse(raw);

      if (
        stored &&
        typeof stored.visitor_id === 'string' &&
        typeof stored.visitor_token === 'string' &&
        typeof stored.expires_at === 'number' &&
        stored.expires_at > Date.now() + 60000
      ) {
        return stored;
      }
    } catch (e) {}

    return null;
  }

  function clearVisitorSession() {
    visitorSession = null;

    try {
      localStorage.removeItem(VISITOR_SESSION_KEY);
    } catch (e) {}
  }

  async function createVisitorSession() {
    if (!anonKey) {
      throw new Error(
        'Widget configuration is missing its public API key.'
      );
    }

    var response = await fetch(
      supabaseUrl + '/functions/v1/chat',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': anonKey,
          'Authorization': 'Bearer ' + anonKey
        },
        body: JSON.stringify({
          action: 'create_visitor_session'
        })
      }
    );

    var data = await response.json().catch(function () {
      return {};
    });

    if (
      !response.ok ||
      typeof data.visitor_id !== 'string' ||
      typeof data.visitor_token !== 'string' ||
      typeof data.expires_at !== 'number'
    ) {
      throw new Error(
        typeof data.error === 'string'
          ? data.error
          : 'تعذر إنشاء جلسة الزائر.'
      );
    }

    visitorSession = {
      visitor_id: data.visitor_id,
      visitor_token: data.visitor_token,
      expires_at: data.expires_at
    };

    try {
      localStorage.setItem(
        VISITOR_SESSION_KEY,
        JSON.stringify(visitorSession)
      );
    } catch (e) {}

    return visitorSession;
  }

  async function getVisitorSession(forceRefresh) {
    if (forceRefresh) {
      clearVisitorSession();
    }

    if (
      visitorSession &&
      visitorSession.expires_at > Date.now() + 60000
    ) {
      return visitorSession;
    }

    visitorSession = readStoredVisitorSession();

    if (visitorSession) {
      return visitorSession;
    }

    return await createVisitorSession();
  }

  // State
  var assistant = null;
  var messages = [];
  var conversationId = null;
  var isOpen = false;
  var loading = false;
  var dom = {};

  // Strict color validation
  function getPrimaryColor() {
    var value = assistant && assistant.primary_color;

    if (
      typeof value === 'string' &&
      /^#[0-9a-fA-F]{6}$/.test(value)
    ) {
      return value;
    }

    return '#0EA5E9';
  }

  // Inject styles
  var style = document.createElement('style');

  style.textContent = [
    '@import url("https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700&display=swap");',

    '.majib-reset { margin:0; padding:0; box-sizing:border-box; font-family:"Tajawal",system-ui,sans-serif; }',

    '.majib-bubble { position:fixed; bottom:24px; left:24px; z-index:2147483647; width:56px; height:56px; border-radius:50%;',
    'display:flex; align-items:center; justify-content:center; cursor:pointer; color:#fff;',
    'box-shadow:0 8px 24px rgba(0,0,0,0.2); transition:transform .2s ease; }',

    '.majib-bubble:hover { transform:scale(1.1); }',

    '.majib-bubble svg { width:26px; height:26px; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }',

    '.majib-window { position:fixed; bottom:24px; left:24px; z-index:2147483647; width:340px; max-width:calc(100vw - 48px);',
    'height:480px; max-height:calc(100vh - 48px); background:#fff; border-radius:16px; overflow:hidden;',
    'box-shadow:0 12px 40px rgba(0,0,0,0.2); display:flex; flex-direction:column; }',

    '.majib-window.rtl { direction:rtl; }',
    '.majib-window.ltr { direction:ltr; }',

    '.majib-header { padding:12px 16px; display:flex; align-items:center; gap:10px; color:#fff; flex-shrink:0; }',

    '.majib-header-avatar { width:36px; height:36px; background:rgba(255,255,255,0.2); border-radius:10px;',
    'display:flex; align-items:center; justify-content:center; flex-shrink:0; }',

    '.majib-header-avatar svg { width:20px; height:20px; fill:none; stroke:#fff; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }',

    '.majib-header-info { flex:1; min-width:0; }',

    '.majib-header-name { font-size:14px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }',

    '.majib-header-status { font-size:11px; opacity:0.8; }',

    '.majib-close { background:none; border:none; color:#fff; cursor:pointer; padding:4px; border-radius:6px; opacity:0.8; }',

    '.majib-close:hover { opacity:1; background:rgba(255,255,255,0.15); }',

    '.majib-close svg { width:18px; height:18px; fill:none; stroke:currentColor; stroke-width:2; }',

    '.majib-messages { flex:1; overflow-y:auto; padding:16px; background:#f8fafc; }',

    '.majib-msg { display:flex; margin-bottom:10px; animation:majib-fade .3s ease; }',

    '.majib-msg.user { justify-content:flex-end; }',
    '.majib-msg.assistant { justify-content:flex-start; }',

    '.majib-bubble-text { max-width:80%; padding:8px 14px; border-radius:14px; font-size:13px; line-height:1.5; }',

    '.majib-msg.user .majib-bubble-text { color:#fff; border-top-left-radius:4px; }',

    '.majib-msg.assistant .majib-bubble-text { background:#fff; color:#334155; border:1px solid #f1f5f9; border-top-right-radius:4px; }',

    '.majib-typing { display:flex; gap:4px; padding:10px 14px; background:#fff; border:1px solid #f1f5f9; border-radius:14px; border-top-right-radius:4px; }',

    '.majib-typing span { width:6px; height:6px; background:#cbd5e1; border-radius:50%; animation:majib-bounce 1.4s infinite ease-in-out; }',

    '.majib-typing span:nth-child(2) { animation-delay:.2s; }',
    '.majib-typing span:nth-child(3) { animation-delay:.4s; }',

    '.majib-input-row { padding:10px; background:#fff; border-top:1px solid #f1f5f9; display:flex; gap:8px; flex-shrink:0; }',

    '.majib-input { flex:1; padding:8px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px;',
    'font-size:13px; font-family:inherit; color:#0f172a; outline:none; transition:border-color .2s; }',

    '.majib-input:focus { border-color:#0EA5E9; }',

    '.majib-send { width:36px; height:36px; border-radius:10px; border:none; cursor:pointer; color:#fff;',
    'display:flex; align-items:center; justify-content:center; flex-shrink:0; transition:opacity .2s; }',

    '.majib-send:disabled { opacity:0.5; cursor:default; }',

    '.majib-send svg { width:16px; height:16px; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }',

    '.majib-error { padding:12px 16px; background:#fef2f2; color:#dc2626; font-size:12px; text-align:center; }',

    '@keyframes majib-fade { from{opacity:0;transform:translateY(6px)} to{opacity:1;transform:translateY(0)} }',

    '@keyframes majib-bounce { 0%,60%,100%{transform:translateY(0)} 30%{transform:translateY(-5px)} }',

    '@media(max-width:480px) { .majib-window { width:100%; left:0; bottom:0; border-radius:0; } .majib-bubble { bottom:16px; left:16px; } }'
  ].join('\n');

  document.head.appendChild(style);

  // SVG icons
  var ICON_CHAT =
    '<svg viewBox="0 0 24 24"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>';

  var ICON_BOT =
    '<svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4"/><line x1="8" y1="16" x2="8" y2="16"/><line x1="16" y1="16" x2="16" y2="16"/></svg>';

  var ICON_CLOSE =
    '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

  var ICON_SEND =
    '<svg viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>';

  function createBubble() {
    var el = document.createElement('div');

    el.className = 'majib-reset majib-bubble';
    el.style.backgroundColor = getPrimaryColor();
    el.innerHTML = ICON_CHAT;

    el.addEventListener('click', openWindow);

    return el;
  }

  function createWindow() {
    var dir =
      assistant && assistant.direction === 'ltr'
        ? 'ltr'
        : 'rtl';

    var el = document.createElement('div');

    el.className = 'majib-reset majib-window ' + dir;

    var header = document.createElement('div');
    header.className = 'majib-header';
    header.style.backgroundColor = getPrimaryColor();

    var avatar = document.createElement('div');
    avatar.className = 'majib-header-avatar';
    avatar.innerHTML = ICON_BOT;

    var info = document.createElement('div');
    info.className = 'majib-header-info';

    var name = document.createElement('div');
    name.className = 'majib-header-name';
    name.textContent =
      (assistant && assistant.name) || 'مَجيب';

    var status = document.createElement('div');
    status.className = 'majib-header-status';
    status.textContent =
      dir === 'rtl' ? 'مساعد ذكي' : 'AI Assistant';

    info.appendChild(name);
    info.appendChild(status);

    var close = document.createElement('button');
    close.className = 'majib-close';
    close.type = 'button';
    close.innerHTML = ICON_CLOSE;

    header.appendChild(avatar);
    header.appendChild(info);
    header.appendChild(close);

    var messageArea = document.createElement('div');
    messageArea.className = 'majib-messages';
    messageArea.id = 'majib-messages';

    var inputRow = document.createElement('div');
    inputRow.className = 'majib-input-row';

    var input = document.createElement('input');
    input.className = 'majib-input';
    input.type = 'text';
    input.placeholder =
      dir === 'rtl' ? 'اكتب رسالتك...' : 'Type your message...';
    input.style.textAlign = dir === 'rtl' ? 'right' : 'left';

    var send = document.createElement('button');
    send.className = 'majib-send';
    send.type = 'button';
    send.disabled = true;
    send.style.backgroundColor = getPrimaryColor();
    send.innerHTML = ICON_SEND;

    inputRow.appendChild(input);
    inputRow.appendChild(send);

    el.appendChild(header);
    el.appendChild(messageArea);
    el.appendChild(inputRow);

    dom.window = el;
    dom.messages = messageArea;
    dom.input = input;
    dom.send = send;
    dom.close = close;

    close.addEventListener('click', closeWindow);
    send.addEventListener('click', sendMessage);

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendMessage();
      }
    });

    input.addEventListener('input', function () {
      send.disabled = !input.value.trim() || loading;
    });

    return el;
  }

  function renderMessages() {
    if (!dom.messages) return;

    dom.messages.textContent = '';

    messages.forEach(function (m) {
      var row = document.createElement('div');
      row.className = 'majib-msg ' + m.role;

      var bubble = document.createElement('div');
      bubble.className = 'majib-bubble-text';
      bubble.textContent = m.content;

      if (m.role === 'user') {
        bubble.style.backgroundColor = getPrimaryColor();
      }

      row.appendChild(bubble);
      dom.messages.appendChild(row);
    });

    if (loading) {
      var typingRow = document.createElement('div');
      typingRow.className = 'majib-msg assistant';

      var typing = document.createElement('div');
      typing.className = 'majib-typing';

      for (var i = 0; i < 3; i++) {
        typing.appendChild(document.createElement('span'));
      }

      typingRow.appendChild(typing);
      dom.messages.appendChild(typingRow);
    }

    dom.messages.scrollTop = dom.messages.scrollHeight;
  }

  function openWindow() {
    if (isOpen) return;

    isOpen = true;

    if (dom.bubble) {
      dom.bubble.style.display = 'none';
    }

    if (!dom.window) {
      createWindow();
    }

    document.body.appendChild(dom.window);
    renderMessages();

    setTimeout(function () {
      if (dom.input) dom.input.focus();
    }, 100);
  }

  function closeWindow() {
    if (!isOpen) return;

    isOpen = false;

    if (dom.window) {
      dom.window.remove();
    }

    if (dom.bubble) {
      dom.bubble.style.display = '';
    }
  }

  async function sendMessage() {
    var messageText = dom.input.value.trim();

    if (!messageText || loading) return;

    messages.push({
      role: 'user',
      content: messageText
    });

    dom.input.value = '';
    dom.send.disabled = true;

    loading = true;
    renderMessages();

    try {
      var session = await getVisitorSession(false);

      var response = await fetch(
        supabaseUrl + '/functions/v1/chat',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': anonKey,
            'Authorization': 'Bearer ' + anonKey
          },
          body: JSON.stringify({
            assistant_id: assistantId,
            message: messageText,
            visitor_id: session.visitor_id,
            visitor_token: session.visitor_token,
            conversation_id: conversationId
          })
        }
      );

      // Refresh the signed session once if the server rejects it.
      if (response.status === 401) {
        session = await getVisitorSession(true);

        response = await fetch(
          supabaseUrl + '/functions/v1/chat',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'apikey': anonKey,
              'Authorization': 'Bearer ' + anonKey
            },
            body: JSON.stringify({
              assistant_id: assistantId,
              message: messageText,
              visitor_id: session.visitor_id,
              visitor_token: session.visitor_token,
              conversation_id: conversationId
            })
          }
        );
      }

      var data = await response.json().catch(function () {
        return {};
      });

      if (!response.ok || data.error) {
        throw new Error(
          typeof data.error === 'string'
            ? data.error
            : 'Request failed: ' + response.status
        );
      }

      if (data.conversation_id) {
        conversationId = data.conversation_id;
      }

      messages.push({
        role: 'assistant',
        content: String(data.reply || '')
      });

    } catch (err) {
      console.error('[Majib] Chat request failed:', err);

      messages.push({
        role: 'assistant',
        content: 'عذرًا، حدث خطأ. يرجى المحاولة مرة أخرى.'
      });

    } finally {
      loading = false;
      renderMessages();

      if (dom.send) {
        dom.send.disabled = !dom.input.value.trim();
      }
    }
  }

  async function init() {
    try {
      if (!anonKey) {
        throw new Error('Widget configuration is missing its public API key.');
      }

      // Use the safe RPC projection instead of reading the assistants table.
      // The server returns only display fields and enforces public/platform access.
      var response = await fetch(
        supabaseUrl + '/rest/v1/rpc/get_assistant_widget_config',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': anonKey,
            'Authorization': 'Bearer ' + anonKey
          },
          body: JSON.stringify({
            p_assistant_id: assistantId
          })
        }
      );

      var data = await response.json().catch(function () {
        return null;
      });

      if (!response.ok) {
        var errorMessage = data && typeof data.message === 'string'
          ? data.message
          : 'تعذر تحميل إعدادات المساعد.';
        throw new Error(errorMessage);
      }

      if (data && Array.isArray(data) && data.length > 0) {
        assistant = data[0];

        messages.push({
          role: 'assistant',
          content: assistant.welcome_message ||
            'مرحبًا! كيف يمكنني مساعدتك؟'
        });
      } else {
        throw new Error('هذا المساعد غير متاح للاستخدام العام أو غير مفعّل.');
      }

    } catch (e) {
      console.error('[Majib] Assistant initialization failed:', e);
    }

    dom.bubble = createBubble();
    document.body.appendChild(dom.bubble);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
