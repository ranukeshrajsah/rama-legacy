(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const STORAGE_KEY = "rama_chats";
  const ACTIVE_KEY = "rama_active_chat";
  const THEME_KEY = "rama_theme";
  const PROFILE_KEY = "rama_response_profile";
  const topicLabels = {
    ethics: "Ethics", meaning_of_life: "Meaning of life", free_will: "Free will",
    knowledge: "Knowledge", metaphysics: "Metaphysics", political_philosophy: "Political philosophy",
    general_philosophy: "General philosophy", religion: "Religion", logic: "Logic",
  };
  const modeLabels = {
    comparison: "Comparison", criticism: "Critique", synthesis: "Synthesis",
    definition: "Definition", argument: "Argument", question_answering: "Open question",
  };

  const sidebar = $("#sidebar");
  const chatList = $("#chatList");
  const messages = $("#messages");
  const welcome = $("#welcome");
  const input = $("#messageInput");
  const responseProfile = $("#responseProfile");
  const sendButton = $("#sendButton");
  const form = $("#composerForm");
  const dialog = $("#feedbackDialog");
  const modelDialog = $("#modelDialog");
  const modelForm = $("#modelForm");
  const modelStatus = $("#modelStatus");
  const directoryDialog = $("#directoryDialog");
  let directoryTarget = null;
  let currentDirectory = "";
  const feedbackForm = $("#feedbackForm");
  const toast = $("#toast");
  let toastTimer;
  let feedbackTarget = null;
  let chats = readChats();
  let activeChatId = localStorage.getItem(ACTIVE_KEY) || "";
  let isSending = false;
  let sentimentEnabled = true;
  const savedProfile = localStorage.getItem(PROFILE_KEY);
  if (savedProfile && ["automatic", "concise", "standard", "deep", "comprehensive"].includes(savedProfile)) {
    responseProfile.value = savedProfile;
  }
  responseProfile.addEventListener("change", () => localStorage.setItem(PROFILE_KEY, responseProfile.value));

  function readChats() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      if (!Array.isArray(stored)) return [];
      return stored.map((chat) => ({
        id: String(chat.id || makeId()),
        title: String(chat.title || "New conversation"),
        updatedAt: Number(chat.updatedAt || Date.now()),
        messages: Array.isArray(chat.messages) ? chat.messages.filter((message) => message && !message.welcome) : [],
      }));
    } catch (_) {
      return [];
    }
  }

  function makeId() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  function currentChat() {
    return chats.find((item) => item.id === activeChatId) || null;
  }

  function storeChats() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(chats));
      localStorage.setItem(ACTIVE_KEY, activeChatId);
      renderChatList();
    } catch (_) {
      showToast("This browser is running out of space. Export this conversation to keep a copy.");
    }
  }

  function createChat(focus = true) {
    const item = { id: makeId(), title: "New conversation", updatedAt: Date.now(), messages: [] };
    chats.unshift(item);
    activeChatId = item.id;
    storeChats();
    renderConversation();
    document.body.classList.remove("sidebar-open");
    if (focus) input.focus();
  }

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 3000);
  }

  function friendlyTopic(topic) {
    if (!topic) return "General philosophy";
    return topicLabels[topic] || topic.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function friendlyMode(mode) {
    return modeLabels[mode] || (mode ? mode.replaceAll("_", " ") : "Open question");
  }

  function formatDate(timestamp) {
    const date = new Date(timestamp || Date.now());
    const today = new Date();
    const sameDay = date.toDateString() === today.toDateString();
    return sameDay ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) :
      date.toLocaleDateString([], { month: "short", day: "numeric" });
  }

  function renderChatList() {
    const needle = $("#searchChats").value.trim().toLocaleLowerCase();
    const visible = [...chats].sort((a, b) => b.updatedAt - a.updatedAt)
      .filter((item) => !needle || item.title.toLocaleLowerCase().includes(needle));
    chatList.replaceChildren();
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "empty-history";
      empty.textContent = needle ? "No conversations match that search." : "Your conversations will appear here.";
      chatList.append(empty);
      return;
    }
    for (const item of visible) {
      const row = document.createElement("div");
      row.className = `chat-item${item.id === activeChatId ? " active" : ""}`;
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.setAttribute("aria-current", item.id === activeChatId ? "page" : "false");
      row.addEventListener("click", () => selectChat(item.id));
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectChat(item.id); }
      });
      const icon = document.createElement("span");
      icon.className = "chat-item-icon";
      icon.textContent = "◌";
      const title = document.createElement("span");
      title.className = "chat-title";
      title.textContent = item.title || "New conversation";
      const date = document.createElement("span");
      date.className = "chat-date";
      date.textContent = formatDate(item.updatedAt);
      const actions = document.createElement("span");
      actions.className = "chat-actions";
      const rename = document.createElement("button");
      rename.className = "chat-action";
      rename.type = "button";
      rename.title = "Rename conversation";
      rename.setAttribute("aria-label", `Rename ${item.title}`);
      rename.textContent = "···";
      rename.addEventListener("click", (event) => {
        event.stopPropagation();
        const value = window.prompt("Name this conversation", item.title);
        if (value && value.trim()) { item.title = value.trim().slice(0, 90); item.updatedAt = Date.now(); storeChats(); renderConversation(); }
      });
      const remove = document.createElement("button");
      remove.className = "chat-action";
      remove.type = "button";
      remove.title = "Delete conversation";
      remove.setAttribute("aria-label", `Delete ${item.title}`);
      remove.textContent = "×";
      remove.addEventListener("click", (event) => { event.stopPropagation(); deleteChat(item.id); });
      actions.append(rename, remove);
      row.append(icon, title, date, actions);
      chatList.append(row);
    }
  }

  function selectChat(id) {
    activeChatId = id;
    storeChats();
    renderConversation();
    document.body.classList.remove("sidebar-open");
  }

  function deleteChat(id) {
    const item = chats.find((chat) => chat.id === id);
    if (!item || !window.confirm(`Delete “${item.title}” from this browser?`)) return;
    chats = chats.filter((chat) => chat.id !== id);
    if (activeChatId === id) activeChatId = chats[0]?.id || "";
    storeChats();
    renderConversation();
  }

  function createMessageRow(role) {
    const row = document.createElement("article");
    row.className = `message-row ${role}`;
    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = role === "user" ? "YOU" : "R";
    const content = document.createElement("div");
    content.className = "message-content";
    row.append(avatar, content);
    messages.append(row);
    return { row, content };
  }

  function appendUserMessage(message) {
    const { content } = createMessageRow("user");
    const bubble = document.createElement("div");
    bubble.className = "user-bubble";
    bubble.textContent = message.text || "";
    content.append(bubble);
  }

  function makeTopicChip(text, extraClass = "") {
    const chip = document.createElement("span");
    chip.className = `topic-chip ${extraClass}`.trim();
    chip.textContent = text;
    return chip;
  }

  function appendAssistantMessage(message, chatItem) {
    const { content } = createMessageRow("assistant");
    const data = message.data || {};
    const card = document.createElement("div");
    card.className = "assistant-card";
    const head = document.createElement("div");
    head.className = "response-head";
    const brand = document.createElement("div");
    brand.className = "response-brand";
    const brandIcon = document.createElement("span");
    brandIcon.className = "response-brand-icon";
    brandIcon.textContent = "R";
    const brandText = document.createElement("span");
    const brandName = document.createElement("strong");
    brandName.textContent = "Rama i01";
    const brandCaption = document.createElement("small");
    brandCaption.textContent = "ONE COHERENT ANSWER · GEMMA + RAMA SOURCES";
    brandText.append(brandName, brandCaption);
    brand.append(brandIcon, brandText);
    const chips = document.createElement("div");
    chips.className = "topic-chips";
    chips.append(makeTopicChip(friendlyTopic(data.topic), "topic"));
    chips.append(makeTopicChip(friendlyMode(data.reasoning_mode || data.response_depth)));
    if (data.response_profile && data.response_profile !== "automatic") {
      chips.append(makeTopicChip(data.response_profile.replaceAll("_", " ") + " depth"));
    } else if (data.response_depth) {
      chips.append(makeTopicChip("Automatic · " + data.response_depth.replaceAll("_", " ")));
    }
    if (Number.isFinite(Number(data.generation_token_budget))) {
      chips.append(makeTopicChip(`Up to ${Number(data.generation_token_budget).toLocaleString()} tokens`));
    }
    if (data.generation_device) chips.append(makeTopicChip("LOCAL MODEL · " + String(data.generation_device).toUpperCase()));
    if (data.feedback_guidance_used) chips.append(makeTopicChip("Saved guidance used", "guidance"));
    head.append(brand, chips);
    const sharedQuestion = document.createElement("div");
    sharedQuestion.className = "shared-question";
    const sharedLabel = document.createElement("strong");
    sharedLabel.textContent = "Your question:";
    const sharedText = document.createElement("span");
    sharedText.textContent = message.question || "";
    sharedQuestion.append(sharedLabel, sharedText);
    const independentStatus = document.createElement("div");
    independentStatus.className = "response-status";
    const independentLanguageFailure = (data.evaluation?.independent_flags || []).includes("language_retry_failed");
    independentStatus.textContent = independentLanguageFailure
      ? data.corpus_status === "complete"
        ? "The non-English draft was withheld; the final answer was checked against Rama records."
        : "Rama could not produce an English-only answer. The non-English draft was withheld."
      : data.corpus_status === "no_relevant_records"
      ? "Rama answered from model knowledge; no matching Rama records were found."
      : data.corpus_status === "error"
        ? "Rama answered from model knowledge; source checking was unavailable."
        : "Rama synthesized this answer using relevant records where available.";
    const text = document.createElement("div");
    text.className = "response-text";
    const finalText = message.text || data.final_answer || data.answer || data.independent_error || "No answer was returned.";
    const presentation = window.RamaResponseRenderer.extractFollowUps(finalText);
    window.RamaResponseRenderer.render(text, presentation.answer);
    card.append(head, sharedQuestion, independentStatus, text);
    if (data.generation_note) {
      const note = document.createElement("div");
      note.className = "generation-note";
      note.textContent = data.generation_note;
      card.append(note);
    }
    const followUps = Array.isArray(data.follow_up_questions) && data.follow_up_questions.length
      ? data.follow_up_questions
      : presentation.questions;
    if (followUps.length) {
      const section = document.createElement("section");
      section.className = "follow-up-section";
      const heading = document.createElement("h3");
      heading.textContent = "Where would you like to explore next?";
      const suggestions = document.createElement("div");
      suggestions.className = "follow-up-list";
      for (const suggestion of followUps.slice(0, 3)) {
        const question = typeof suggestion === "string" ? suggestion : suggestion?.question;
        if (typeof question !== "string" || !question.trim()) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "follow-up-button";
        const label = document.createElement("span");
        label.textContent = question.trim();
        const indicator = document.createElement("span");
        indicator.className = "follow-up-indicator";
        indicator.setAttribute("aria-hidden", "true");
        indicator.textContent = "→";
        button.append(label, indicator);
        button.addEventListener("click", () => submit(question.trim()));
        suggestions.append(button);
      }
      if (suggestions.childElementCount) {
        section.append(heading, suggestions);
        card.append(section);
      }
    }

    {
      const corpus = document.createElement("section");
      corpus.className = "corpus-response";
      const corpusHeading = document.createElement("div");
      corpusHeading.className = "corpus-heading";
      const number = document.createElement("span");
      number.className = "corpus-number";
      number.textContent = "S";
      const label = document.createElement("span");
      label.textContent = "RAMA CORPUS SUPPORT";
      corpusHeading.append(number, label);
      const corpusStatus = document.createElement("div");
      corpusStatus.className = "response-status";
      const corpusFlags = data.evaluation?.corpus_flags || [];
      const citationWarning = corpusFlags.includes("missing_citations") || corpusFlags.includes("invalid_citations");
      const corpusLanguageFailure = corpusFlags.includes("language_retry_failed");
      corpusStatus.textContent = corpusLanguageFailure
        ? "Rama could not produce an English-only source-grounded answer. The non-English draft was withheld."
        : data.corpus_status === "no_relevant_records"
        ? "No directly relevant Rama records were found for this question."
        : data.corpus_status === "error" ? "The answer is available, but Rama's corpus could not be checked."
          : citationWarning ? "Some source references need review; inspect the retrieved records below."
            : "Relevant Rama records informed the answer; cited record IDs can be checked below.";
      corpus.append(corpusHeading, corpusStatus);
      const sources = Array.isArray(data.sources) ? data.sources : [];
      if (sources.length) {
        const details = document.createElement("details");
        details.className = "sources";
        const summary = document.createElement("summary");
        summary.textContent = "Inspect cited Rama records · " + sources.length;
        const list = document.createElement("div");
        list.className = "sources-list";
        for (const source of sources) {
          const sourceItem = document.createElement("div");
          sourceItem.className = "source-item";
          const name = document.createElement("strong");
          name.textContent = source.record_id || source.document_id || "Local corpus record";
          const location = document.createElement("span");
          location.textContent = source.source_location ? " · " + source.source_location : "";
          const topic = document.createElement("span");
          topic.textContent = source.topic ? " · " + source.topic : "";
          const question = document.createElement("p");
          question.textContent = source.question ? "Original input: " + source.question : "";
          const body = document.createElement("pre");
          body.textContent = source.text || "Source text unavailable.";
          sourceItem.append(name, location, topic, question, body);
          list.append(sourceItem);
        }
        details.append(summary, list);
        corpus.append(details);
      }
      card.append(corpus);
    }

    if (data.independent_answer && data.independent_answer !== (message.text || data.final_answer || data.answer)) {
      const draftDetails = document.createElement("details");
      draftDetails.className = "sources independent-draft";
      const draftSummary = document.createElement("summary");
      draftSummary.textContent = "See the initial draft";
      const draftText = document.createElement("div");
      draftText.className = "response-text";
      draftText.textContent = data.independent_answer;
      draftDetails.append(draftSummary, draftText);
      card.append(draftDetails);
    }

    const actions = document.createElement("div");
    actions.className = "message-actions";
    const copy = makeAction("⧉", "Copy answer", "copy");
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(message.text || ""); showToast("Rama’s answer copied."); }
      catch (_) { showToast("Copy is not available in this browser."); }
    });
    const spacer = document.createElement("span");
    spacer.className = "action-spacer";
    const edit = makeAction("✎", "Edit and save correction", "edit");
    edit.addEventListener("click", () => openFeedback(message, chatItem));
    actions.append(copy, spacer, edit);
    if (message.feedbackSaved) {
      const saved = document.createElement("span");
      saved.className = "feedback-saved";
      saved.textContent = "Saved for review";
      actions.append(saved);
    }
    card.append(actions);
    content.append(card);
    if (data.sentiment) showSentiment(data.sentiment);
    return content;
  }

  function makeAction(glyph, label, className) {
    const button = document.createElement("button");
    button.className = `message-action ${className}`;
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.textContent = glyph;
    if (["helpful", "needs-work", "edit"].includes(className)) {
      const text = document.createElement("span");
      text.textContent = label;
      button.append(text);
    }
    return button;
  }

  function renderConversation() {
    const item = currentChat();
    messages.replaceChildren();
    welcome.hidden = Boolean(item?.messages?.length);
    $("#activeTitle").textContent = item?.title && item.title !== "New conversation" ? item.title : "A space to think";
    if (item) {
      for (const message of item.messages) {
        if (message.role === "user") appendUserMessage(message);
        else if (message.role === "assistant" && !message.error && !message.pending) appendAssistantMessage(message, item);
        else if (message.error) appendError(message.text);
      }
      const latest = [...item.messages].reverse().find((message) => message.role === "assistant" && message.data?.sentiment);
      showSentiment(latest?.data?.sentiment || null);
    } else {
      showSentiment(null);
    }
    requestAnimationFrame(() => { const scroller = $("#conversationScroll"); scroller.scrollTop = scroller.scrollHeight; });
  }

  function appendError(text) {
    const { content } = createMessageRow("assistant");
    const box = document.createElement("div");
    box.className = "error-card";
    box.textContent = text;
    content.append(box);
  }

  function showPending() {
    const { content } = createMessageRow("assistant");
    const pending = document.createElement("div");
    pending.className = "pending-card";
    const section = document.createElement("section");
    section.className = "pending-response";
    const heading = document.createElement("strong");
    heading.textContent = "RAMA KNOWLEDGE SYNTHESIS";
    const status = document.createElement("div");
    status.className = "response-status";
    status.textContent = "Searching relevant Rama records before generating an answer…";
    const body = document.createElement("div");
    body.className = "response-text";
    section.append(heading, status, body);
    pending.append(section);
    content.append(pending);
    $("#sentimentLabel").textContent = sentimentEnabled ? "Thinking" : "Off";
    $("#sentimentBar").className = "meter-track";
    return {
      setStatus(value) { status.textContent = value; },
      setAnswer(text) { window.RamaResponseRenderer.render(body, text || ""); },
    };
  }

  function showSentiment(value) {
    const track = $("#sentimentBar");
    const label = $("#sentimentLabel");
    if (!sentimentEnabled) { track.className = "meter-track"; label.textContent = "Off"; return; }
    const raw = String(value?.label || "").toLowerCase();
    track.className = `meter-track ${["positive", "neutral", "negative"].includes(raw) ? raw : ""}`.trim();
    label.textContent = ["positive", "neutral", "negative"].includes(raw) ? raw : raw === "unavailable" ? "Unavailable" : "Ready";
  }

  function autoGrow() {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  }

  async function submit(textOverride = "") {
    const text = String(textOverride || input.value);
    if (!text.trim() || isSending) return;
    let item = currentChat();
    if (!item) { createChat(false); item = currentChat(); }
    if (welcome && !item.messages.length) welcome.hidden = true;
    const priorMessages = item.messages.filter((message) => ["user", "assistant"].includes(message.role) && !message.error);
    item.messages.push({ role: "user", text, createdAt: Date.now() });
    if (item.title === "New conversation") item.title = text.length > 44 ? `${text.slice(0, 43).trimEnd()}…` : text;
    item.updatedAt = Date.now();
    activeChatId = item.id;
    storeChats();
    if (!textOverride) { input.value = ""; autoGrow(); }
    renderConversation();
    isSending = true;
    sendButton.disabled = true;
    const pendingView = showPending();
    document.body.classList.remove("sidebar-open");
    try {
      const history = priorMessages.map((message) => ({
        role: message.role,
        content: message.role === "user" ? message.text : (message.data?.final_answer || message.data?.answer || message.text),
      }));
      const profile = responseProfile.value || "automatic";
      let corpusData = {};
      let corpusError = "";
      pendingView.setStatus("Rama records are retrieved first; the model is composing one synthesized answer…");
      try {
        const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: text, history, stage: "corpus", response_profile: profile }) });
        corpusData = await response.json();
        if (!response.ok) throw new Error(corpusData.error || "Rama's answer could not be generated.");
        pendingView.setAnswer(corpusData.final_answer || corpusData.answer || corpusData.corpus_response || "");
        pendingView.setStatus(corpusData.corpus_status === "no_relevant_records"
          ? "No relevant database records were found; using the model's fallback knowledge."
          : corpusData.corpus_status === "error"
            ? corpusData.generation_note || "The answer is ready, but database retrieval or source checking reported an issue."
            : "Answer synthesized from relevant Rama records where available.");
      } catch (error) {
        corpusError = error.message || "Rama's final answer could not be generated.";
        pendingView.setAnswer(corpusError);
        pendingView.setStatus("Answer unavailable.");
      }
      const finalAnswer = corpusData.final_answer || corpusData.answer || corpusData.corpus_response || corpusError || "";
      const data = { ...corpusData,
        answer: finalAnswer, final_answer: finalAnswer, independent_answer: "",
        independent_status: "not_requested",
        independent_error: "",
        corpus_status: corpusError ? "error" : (corpusData.corpus_status || "error"),
        corpus_error: corpusError,
        feedback_guidance_used: Boolean(corpusData.feedback_guidance_used),
        independent_generation: null,
        corpus_generation: corpusData.corpus_generation || null,
        evaluation: {
          ...(corpusData.evaluation || {}),
          flags: [...new Set(corpusData.evaluation?.flags || [])],
          independent_flags: [],
          corpus_flags: corpusData.evaluation?.corpus_flags || [],
        },
        generation_note: corpusData.generation_note || "",
      };
      data.follow_up_questions = Array.isArray(corpusData.follow_up_questions)
        ? corpusData.follow_up_questions
        : window.RamaResponseRenderer.extractFollowUps(finalAnswer).questions;
      item.messages.push({ role: "assistant", text: finalAnswer, data, question: text, createdAt: Date.now() });
      item.updatedAt = Date.now();
      storeChats();
      renderConversation();
    } catch (error) {
      item.messages.push({ role: "assistant", text: error.message || "Rama could not reach the local model.", error: true, createdAt: Date.now() });
      item.updatedAt = Date.now();
      storeChats();
      renderConversation();
    } finally {
      isSending = false;
      sendButton.disabled = false;
      input.focus();
    }
  }

  function openFeedback(message, chatItem) {
    feedbackTarget = { message, chatItem };
    $("#feedbackAnswer").value = message.data?.answer || message.text || "";
    $("#feedbackTopic").value = friendlyTopic(message.data?.topic || "").replace("General philosophy", "");
    $("#feedbackStatus").textContent = "Saved corrections are considered only when this same question returns.";
    $("#saveFeedback").disabled = false;
    if (!dialog.open) dialog.showModal();
    setTimeout(() => $("#feedbackAnswer").focus(), 20);
  }

  async function postFeedback({ question, answer, topic }) {
    const response = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, answer, topic, language: "en" }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not save this correction.");
    return data;
  }

  function findQuestion(chatItem, message) {
    const index = chatItem.messages.indexOf(message);
    for (let i = index - 1; i >= 0; i--) if (chatItem.messages[i].role === "user") return chatItem.messages[i].text;
    return "";
  }

  feedbackForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!feedbackTarget) return;
    const { message, chatItem } = feedbackTarget;
    const question = message.question || findQuestion(chatItem, message);
    const answer = $("#feedbackAnswer").value.trim();
    if (!answer) { $("#feedbackStatus").textContent = "Add a correction before saving."; return; }
    const save = $("#saveFeedback");
    save.disabled = true;
    save.innerHTML = "Saving…";
    $("#feedbackStatus").textContent = "Writing your correction to the local review file…";
    try {
      const data = await postFeedback({ question, answer, topic: $("#feedbackTopic").value.trim() });
      message.feedbackSaved = true;
      message.feedbackRecordId = data.record_id;
      message.question = question;
      message.data.feedback_guidance_used = message.data.feedback_guidance_used || false;
      chatItem.updatedAt = Date.now();
      storeChats();
      dialog.close();
      feedbackTarget = null;
      renderConversation();
      showToast(data.updated ? "Saved correction updated for this question." : "Correction saved for future processing.");
    } catch (error) {
      $("#feedbackStatus").textContent = error.message;
      save.disabled = false;
    } finally {
      save.textContent = "Save correction →";
    }
  });

  function download(name, content, type = "application/json") {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function safeFilename(value) {
    return (value || "rama-conversation").normalize("NFKD").replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "").slice(0, 52) || "rama-conversation";
  }

  function exportCurrent() {
    const item = currentChat();
    if (!item || !item.messages.length) { showToast("This conversation is empty."); return; }
    download(`${safeFilename(item.title)}.json`, JSON.stringify({ exported_at: new Date().toISOString(), ...item }, null, 2));
    showToast("Conversation saved as a JSON file.");
  }

  function exportAll() {
    if (!chats.length) { showToast("There are no conversations to export."); return; }
    download("rama-conversations.json", JSON.stringify({ exported_at: new Date().toISOString(), conversations: chats }, null, 2));
    showToast("All conversations saved as a JSON file.");
  }

  async function checkStatus() {
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      const state = await response.json();
      const ready = Boolean(state.ready);
      const pill = $("#modelPill");
      pill.classList.toggle("offline", !ready);
      $("#modelLabel").textContent = ready
        ? `${state.model || state.model_path || "Local model"}${state.adapter || state.adapter_path ? " + adapter" : ""}`
        : "Load a local model";
      sentimentEnabled = Boolean(state.sentiment_enabled);
      if (!sentimentEnabled) showSentiment(null);
      pill.title = ready
        ? `${state.model || state.model_path}${state.device ? ` · ${state.device}` : ""}${state.precision ? ` · ${state.precision}` : ""}`
        : "Choose and load a local Transformers model";
      $("#unloadModel").disabled = !ready || ["loading", "unloading", "generating"].includes(state.phase);
      $("#loadModel").disabled = ["loading", "unloading", "generating"].includes(state.phase);
      if (state.default_device && !$("#device").dataset.userSelected) $("#device").value = state.default_device;
      modelStatus.textContent = ready
        ? `Loaded on ${state.device || "unknown device"} · ${state.precision || "automatic precision"}`
        : state.error || "No model loaded. Load one to start chatting.";
    } catch (_) {
      $("#modelPill").classList.add("offline");
      $("#modelLabel").textContent = "Local server unavailable";
      modelStatus.textContent = "Could not reach the local Rama server.";
      sentimentEnabled = false;
      showSentiment(null);
    }
  }

  async function postJson(endpoint, payload) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "The local model operation failed.");
    return data;
  }

  $("#modelPill").addEventListener("click", () => {
    if (!modelDialog.open) modelDialog.showModal();
  });
  $("#closeModel").addEventListener("click", () => modelDialog.close());
  $("#modelMode").addEventListener("change", (event) => {
    const adapterMode = event.target.value === "adapter";
    $("#adapterField").classList.toggle("hidden", !adapterMode);
    $("#adapterPath").required = adapterMode;
  });
  $("#device").addEventListener("change", (event) => {
    event.target.dataset.userSelected = "true";
  });
  modelForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("#loadModel");
    button.disabled = true;
    $("#unloadModel").disabled = true;
    modelStatus.textContent = "Loading model and preparing local inference…";
    try {
      await postJson("/api/load", {
        model: $("#modelPath").value.trim(),
        mode: $("#modelMode").value,
        adapter: $("#adapterPath").value.trim(),
        device: $("#device").value,
        precision: $("#precision").value,
      });
      await checkStatus();
      modelDialog.close();
      showToast("Model loaded. Rama is ready.");
    } catch (error) {
      modelStatus.textContent = error.message;
      button.disabled = false;
    }
  });
  $("#unloadModel").addEventListener("click", async () => {
    $("#unloadModel").disabled = true;
    $("#loadModel").disabled = true;
    modelStatus.textContent = "Unloading model and releasing memory…";
    try {
      await postJson("/api/unload", {});
      await checkStatus();
      showToast("Model unloaded.");
    } catch (error) {
      modelStatus.textContent = error.message;
      $("#unloadModel").disabled = false;
      $("#loadModel").disabled = false;
    }
  });

  async function browseDirectory(path) {
    const status = $("#directoryStatus");
    const list = $("#directoryList");
    currentDirectory = "";
    $("#selectDirectory").disabled = true;
    status.textContent = "Reading folders…";
    list.replaceChildren();
    try {
      const response = await fetch(`/api/browse?path=${encodeURIComponent(path)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not browse this folder.");
      currentDirectory = data.path;
      $("#selectDirectory").disabled = false;
      $("#directoryPath").value = data.path;
      const entries = [];
      if (data.parent) entries.push({ name: "Up one folder", path: data.parent, parent: true });
      entries.push(...data.directories);
      if (data.truncated) status.textContent = "Showing the first 500 folders.";
      else status.textContent = data.directories.length ? "" : "No subfolders in this location.";
      for (const entry of entries) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "directory-entry";
        const name = document.createElement("span");
        name.textContent = entry.parent ? `↑ ${entry.name}` : `📁 ${entry.name}`;
        const action = document.createElement("span");
        action.textContent = "Open";
        row.append(name, action);
        row.addEventListener("click", () => browseDirectory(entry.path));
        list.append(row);
      }
    } catch (error) {
      status.textContent = error.message;
    }
  }

  function openDirectoryPicker(target) {
    directoryTarget = target;
    if (!directoryDialog.open) directoryDialog.showModal();
    const current = target.value.trim() || "/";
    browseDirectory(current);
  }
  $("#browseModel").addEventListener("click", () => openDirectoryPicker($("#modelPath")));
  $("#browseAdapter").addEventListener("click", () => openDirectoryPicker($("#adapterPath")));
  $("#openDirectory").addEventListener("click", () => browseDirectory($("#directoryPath").value.trim() || "/"));
  $("#directoryPath").addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); browseDirectory($("#directoryPath").value.trim() || "/"); }
  });
  $("#selectDirectory").addEventListener("click", () => {
    if (directoryTarget) directoryTarget.value = currentDirectory;
    directoryDialog.close();
    directoryTarget = null;
  });
  $("#closeDirectory").addEventListener("click", () => {
    directoryDialog.close();
    directoryTarget = null;
  });

  function applyTheme(theme) {
    const light = theme === "light";
    document.body.classList.toggle("light-theme", light);
    $("#themeGlyph").textContent = light ? "☾" : "☼";
    $("#themeToggle").title = light ? "Switch to dark theme" : "Switch to light theme";
    $("#themeToggle").setAttribute("aria-label", $("#themeToggle").title);
    localStorage.setItem(THEME_KEY, light ? "light" : "dark");
  }

  $("#newChat").addEventListener("click", () => createChat());
  $("#searchChats").addEventListener("input", renderChatList);
  $("#exportCurrent").addEventListener("click", exportCurrent);
  $("#exportAll").addEventListener("click", exportAll);
  $("#themeToggle").addEventListener("click", () => applyTheme(document.body.classList.contains("light-theme") ? "dark" : "light"));
  $("#openSidebar").addEventListener("click", () => document.body.classList.add("sidebar-open"));
  $("#closeSidebar").addEventListener("click", () => document.body.classList.remove("sidebar-open"));
  $("#sidebarScrim").addEventListener("click", () => document.body.classList.remove("sidebar-open"));
  $("#closeFeedback").addEventListener("click", () => { dialog.close(); feedbackTarget = null; });
  dialog.addEventListener("click", (event) => { if (event.target === dialog) { dialog.close(); feedbackTarget = null; } });
  form.addEventListener("submit", (event) => { event.preventDefault(); submit(); });
  input.addEventListener("input", autoGrow);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); }
  });
  $$(".prompt-card").forEach((card) => card.addEventListener("click", () => submit(card.dataset.prompt || "")));
  document.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === "k") { event.preventDefault(); createChat(); }
    else if ((event.metaKey || event.ctrlKey) && key === "f") { event.preventDefault(); $("#searchChats").focus(); }
    else if (event.key === "Escape") document.body.classList.remove("sidebar-open");
  });

  if (!chats.length) {
    const first = { id: makeId(), title: "New conversation", updatedAt: Date.now(), messages: [] };
    chats.push(first);
    activeChatId = first.id;
  } else if (!chats.some((item) => item.id === activeChatId)) {
    activeChatId = [...chats].sort((a, b) => b.updatedAt - a.updatedAt)[0].id;
  }
  applyTheme(localStorage.getItem(THEME_KEY) || "dark");
  storeChats();
  renderConversation();
  checkStatus();
})();
