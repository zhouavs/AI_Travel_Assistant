"use client";

import { startTransition, useEffect, useState } from "react";

import {
  DEFAULT_TRIP_REQUEST,
  PACE_LABELS,
  type ChatMessage,
  type Itinerary,
  type Pace,
  type PlanResponse,
  type TripRequest,
} from "@/types/trip";

const STORAGE_KEY = "ai-travel-assistant:draft";
const suggestionPrompts = [
  "把预算降到 6000，并把最后一天改成购物。",
  "整体节奏再轻松一点，减少跨区移动。",
  "多加一点本地美食推荐，晚餐更有特色。",
  "调成更适合亲子出行的版本。",
];

type DraftPayload = {
  tripId: string | null;
  tripRequest: TripRequest;
  itinerary: Itinerary | null;
  chatHistory: ChatMessage[];
  updatedAt: string | null;
};

function splitList(value: string) {
  return value
    .split(/[，,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function joinList(values: string[]) {
  return values.join("，");
}

function loadDraft() {
  if (typeof window === "undefined") {
    return null;
  }

  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw) as DraftPayload;
  } catch {
    return null;
  }
}

function saveDraft(payload: DraftPayload) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

function formatDateLabel(value: string) {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).format(date);
}

function itineraryToMarkdown(itinerary: Itinerary) {
  const sections = [
    `# ${itinerary.title}`,
    "",
    `- 目的地：${itinerary.tripSummary.destination}`,
    `- 天数：${itinerary.tripSummary.totalDays}`,
    `- 风格：${itinerary.tripSummary.travelStyle.join(" / ")}`,
    `- 节奏：${itinerary.tripSummary.pace}`,
    "",
    "## 预算",
    `- 总预算：${itinerary.budget.totalEstimate}`,
    `- 住宿：${itinerary.budget.accommodation}`,
    `- 交通：${itinerary.budget.transport}`,
    `- 餐饮：${itinerary.budget.food}`,
    `- 门票：${itinerary.budget.tickets}`,
    `- 其他：${itinerary.budget.miscellaneous}`,
    "",
    "## 每日安排",
  ];

  itinerary.dailyPlans.forEach((plan) => {
    sections.push(`### Day ${plan.day} · ${plan.theme}`);
    sections.push(`- 日期：${plan.date}`);
    sections.push(`- 上午：${plan.morning.join("；")}`);
    sections.push(`- 下午：${plan.afternoon.join("；")}`);
    sections.push(`- 晚上：${plan.evening.join("；")}`);
    sections.push(`- 餐饮：${plan.meals.join("；")}`);
    sections.push(`- 交通：${plan.transport.join("；")}`);
    sections.push(`- 预计花费：${plan.estimatedCost}`);
    sections.push("");
  });

  sections.push("## 提示");
  itinerary.tips.forEach((tip) => sections.push(`- ${tip}`));

  if (itinerary.assumptions.length > 0) {
    sections.push("");
    sections.push("## 假设说明");
    itinerary.assumptions.forEach((assumption) => sections.push(`- ${assumption}`));
  }

  return sections.join("\n");
}

async function postJson<T>(url: string, payload: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;

  if (!response.ok) {
    throw new Error(data.error ?? "请求失败，请稍后重试");
  }

  return data;
}

export default function Home() {
  const [tripRequest, setTripRequest] = useState<TripRequest>(DEFAULT_TRIP_REQUEST);
  const [tripId, setTripId] = useState<string | null>(null);
  const [itinerary, setItinerary] = useState<Itinerary | null>(null);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [followUp, setFollowUp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "planning" | "revising">("idle");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const draft = loadDraft();

    startTransition(() => {
      if (draft) {
        setTripId(draft.tripId);
        setTripRequest(draft.tripRequest);
        setItinerary(draft.itinerary);
        setChatHistory(draft.chatHistory);
        setUpdatedAt(draft.updatedAt);
      }

      setHydrated(true);
    });
  }, []);

  useEffect(() => {
    if (!hydrated) {
      return;
    }

    saveDraft({
      tripId,
      tripRequest,
      itinerary,
      chatHistory,
      updatedAt,
    });
  }, [chatHistory, hydrated, itinerary, tripId, tripRequest, updatedAt]);

  const isBusy = status !== "idle";

  async function handleGenerate() {
    setStatus("planning");
    setError(null);
    setCopyMessage(null);

    try {
      const response = await postJson<PlanResponse>("/api/plan", {
        tripRequest,
      });

      setTripId(response.tripId);
      setItinerary(response.itinerary);
      setUpdatedAt(new Date().toISOString());
      setChatHistory([
        {
          role: "assistant",
          content: "第一版行程已经生成，你可以继续告诉我想怎么调。",
        },
      ]);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "生成失败，请稍后重试");
    } finally {
      setStatus("idle");
    }
  }

  async function handleRevise() {
    if (!itinerary || !followUp.trim()) {
      return;
    }

    setStatus("revising");
    setError(null);
    setCopyMessage(null);

    const userMessage: ChatMessage = {
      role: "user",
      content: followUp.trim(),
    };

    try {
      const nextHistory = [...chatHistory, userMessage];
      const response = await postJson<PlanResponse>("/api/revise", {
        tripId,
        userInstruction: followUp.trim(),
        currentItinerary: itinerary,
        history: nextHistory,
      });

      setItinerary(response.itinerary);
      setChatHistory([
        ...nextHistory,
        {
          role: "assistant",
          content: "行程已按你的要求更新。",
        },
      ]);
      setUpdatedAt(new Date().toISOString());
      setFollowUp("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "修改失败，请稍后重试");
    } finally {
      setStatus("idle");
    }
  }

  async function handleExport() {
    if (!itinerary) {
      return;
    }

    try {
      await navigator.clipboard.writeText(itineraryToMarkdown(itinerary));
      setCopyMessage("Markdown 已复制到剪贴板");
    } catch {
      setCopyMessage("复制失败，请检查浏览器权限");
    }
  }

  function updateListField(field: "styles" | "mustInclude" | "avoid", value: string) {
    setTripRequest((current) => ({
      ...current,
      [field]: splitList(value),
    }));
  }

  return (
    <main className="min-h-screen px-4 py-6 sm:px-6 lg:px-10">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 lg:flex-row">
        <section className="w-full rounded-[32px] border border-[var(--border)] bg-[var(--card)]/90 p-6 shadow-[0_18px_50px_rgba(25,38,35,0.08)] backdrop-blur lg:max-w-[430px]">
          <div className="space-y-4">
            <span className="inline-flex rounded-full border border-[var(--border)] bg-white/70 px-3 py-1 text-xs font-semibold tracking-[0.24em] text-[var(--muted)] uppercase">
              MVP Demo
            </span>
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-tight text-[var(--foreground)] sm:text-4xl">
                AI 旅行助手
              </h1>
              <p className="text-sm leading-7 text-[var(--muted)]">
                先生成一版结构化行程，再通过对话继续修改。未配置 DeepSeek 时，接口会自动回退到本地演示数据，方便你先看完整交互。
              </p>
            </div>
          </div>

          <div className="mt-8 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
              <label className="space-y-2 text-sm text-[var(--foreground)]">
                <span className="font-medium">出发地</span>
                <input
                  className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                  value={tripRequest.origin ?? ""}
                  onChange={(event) =>
                    setTripRequest((current) => ({
                      ...current,
                      origin: event.target.value,
                    }))
                  }
                  placeholder="例如：上海"
                />
              </label>

              <label className="space-y-2 text-sm text-[var(--foreground)]">
                <span className="font-medium">目的地</span>
                <input
                  className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                  value={tripRequest.destination}
                  onChange={(event) =>
                    setTripRequest((current) => ({
                      ...current,
                      destination: event.target.value,
                    }))
                  }
                  placeholder="例如：东京"
                />
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <label className="space-y-2 text-sm text-[var(--foreground)]">
                <span className="font-medium">开始日期</span>
                <input
                  type="date"
                  className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                  value={tripRequest.startDate}
                  onChange={(event) =>
                    setTripRequest((current) => ({
                      ...current,
                      startDate: event.target.value,
                    }))
                  }
                />
              </label>

              <label className="space-y-2 text-sm text-[var(--foreground)]">
                <span className="font-medium">结束日期</span>
                <input
                  type="date"
                  className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                  value={tripRequest.endDate}
                  onChange={(event) =>
                    setTripRequest((current) => ({
                      ...current,
                      endDate: event.target.value,
                    }))
                  }
                />
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
              <label className="space-y-2 text-sm text-[var(--foreground)]">
                <span className="font-medium">预算</span>
                <input
                  type="number"
                  min="0"
                  className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                  value={tripRequest.budgetCny ?? ""}
                  onChange={(event) =>
                    setTripRequest((current) => ({
                      ...current,
                      budgetCny: event.target.value ? Number(event.target.value) : undefined,
                    }))
                  }
                  placeholder="CNY"
                />
              </label>

              <label className="space-y-2 text-sm text-[var(--foreground)]">
                <span className="font-medium">成人</span>
                <input
                  type="number"
                  min="1"
                  className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                  value={tripRequest.travelers.adults}
                  onChange={(event) =>
                    setTripRequest((current) => ({
                      ...current,
                      travelers: {
                        ...current.travelers,
                        adults: Number(event.target.value || 1),
                      },
                    }))
                  }
                />
              </label>

              <label className="space-y-2 text-sm text-[var(--foreground)]">
                <span className="font-medium">儿童</span>
                <input
                  type="number"
                  min="0"
                  className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                  value={tripRequest.travelers.children}
                  onChange={(event) =>
                    setTripRequest((current) => ({
                      ...current,
                      travelers: {
                        ...current.travelers,
                        children: Number(event.target.value || 0),
                      },
                    }))
                  }
                />
              </label>
            </div>

            <div className="space-y-2 text-sm text-[var(--foreground)]">
              <span className="font-medium">行程节奏</span>
              <div className="grid grid-cols-3 gap-2">
                {(["relaxed", "balanced", "packed"] as Pace[]).map((pace) => (
                  <button
                    key={pace}
                    type="button"
                    className={`rounded-2xl border px-3 py-3 text-sm font-medium transition ${
                      tripRequest.pace === pace
                        ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                        : "border-[var(--border)] bg-white text-[var(--foreground)] hover:border-[var(--accent)]"
                    }`}
                    onClick={() => setTripRequest((current) => ({ ...current, pace }))}
                  >
                    {PACE_LABELS[pace]}
                  </button>
                ))}
              </div>
            </div>

            <label className="space-y-2 text-sm text-[var(--foreground)]">
              <span className="font-medium">旅行风格</span>
              <input
                className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                value={joinList(tripRequest.styles)}
                onChange={(event) => updateListField("styles", event.target.value)}
                placeholder="例如：美食，购物，citywalk"
              />
            </label>

            <label className="space-y-2 text-sm text-[var(--foreground)]">
              <span className="font-medium">必去项</span>
              <input
                className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                value={joinList(tripRequest.mustInclude)}
                onChange={(event) => updateListField("mustInclude", event.target.value)}
                placeholder="例如：迪士尼海洋，上野公园"
              />
            </label>

            <label className="space-y-2 text-sm text-[var(--foreground)]">
              <span className="font-medium">规避项</span>
              <input
                className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                value={joinList(tripRequest.avoid)}
                onChange={(event) => updateListField("avoid", event.target.value)}
                placeholder="例如：红眼航班，过度赶路"
              />
            </label>

            <label className="space-y-2 text-sm text-[var(--foreground)]">
              <span className="font-medium">补充说明</span>
              <textarea
                rows={4}
                className="w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
                value={tripRequest.notes ?? ""}
                onChange={(event) =>
                  setTripRequest((current) => ({
                    ...current,
                    notes: event.target.value,
                  }))
                }
                placeholder="例如：第一次去东京，想拍照和吃好一点。"
              />
            </label>

            <button
              type="button"
              onClick={handleGenerate}
              disabled={isBusy}
              className="flex w-full items-center justify-center rounded-2xl bg-[var(--accent)] px-4 py-4 text-sm font-semibold text-white transition hover:bg-[var(--accent-strong)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {status === "planning" ? "正在生成行程..." : "生成第一版行程"}
            </button>
          </div>

          <div className="mt-8 border-t border-[var(--border)] pt-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[var(--foreground)]">继续调整</h2>
              {updatedAt ? (
                <span className="text-xs text-[var(--muted)]">
                  最近更新 {new Date(updatedAt).toLocaleString("zh-CN")}
                </span>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {suggestionPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="rounded-full border border-[var(--border)] bg-white/80 px-3 py-2 text-xs text-[var(--foreground)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  onClick={() => setFollowUp(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>

            <textarea
              rows={4}
              className="mt-4 w-full rounded-2xl border border-[var(--border)] bg-white px-4 py-3 outline-none transition focus:border-[var(--accent)]"
              value={followUp}
              onChange={(event) => setFollowUp(event.target.value)}
              placeholder="例如：把预算降到 6000，并把最后一天改成购物。"
            />

            <button
              type="button"
              onClick={handleRevise}
              disabled={isBusy || !itinerary || !followUp.trim()}
              className="mt-4 flex w-full items-center justify-center rounded-2xl border border-[var(--accent)] px-4 py-4 text-sm font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/8 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {status === "revising" ? "正在修改行程..." : "按对话更新行程"}
            </button>

            <div className="mt-4 space-y-2">
              {chatHistory.map((message, index) => (
                <div
                  key={`${message.role}-${index}`}
                  className={`rounded-2xl px-4 py-3 text-sm leading-6 ${
                    message.role === "user"
                      ? "bg-[var(--accent)]/12 text-[var(--foreground)]"
                      : "bg-white text-[var(--muted)]"
                  }`}
                >
                  <span className="mb-1 block text-xs font-semibold uppercase tracking-[0.18em] text-[var(--muted)]">
                    {message.role === "user" ? "用户" : "助手"}
                  </span>
                  {message.content}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="min-w-0 flex-1 rounded-[32px] border border-[var(--border)] bg-[var(--card)]/85 p-6 shadow-[0_18px_50px_rgba(25,38,35,0.08)] backdrop-blur">
          <div className="flex flex-col gap-4 border-b border-[var(--border)] pb-6 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-2">
              <span className="inline-flex rounded-full bg-[var(--accent)]/10 px-3 py-1 text-xs font-semibold tracking-[0.18em] text-[var(--accent)] uppercase">
                Result Board
              </span>
              <h2 className="text-2xl font-semibold tracking-tight text-[var(--foreground)]">
                {itinerary?.title ?? "先生成第一版行程"}
              </h2>
              <p className="max-w-2xl text-sm leading-7 text-[var(--muted)]">
                {itinerary
                  ? `版本 ${itinerary.version} · ${itinerary.tripSummary.destination} · ${itinerary.tripSummary.travelStyle.join(" / ")}`
                  : "左侧输入需求后，右侧会展示结构化的每日行程、预算和假设说明。"}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {tripId ? (
                <span className="rounded-full border border-[var(--border)] bg-white px-3 py-2 text-xs text-[var(--muted)]">
                  Trip ID: {tripId}
                </span>
              ) : null}
              <button
                type="button"
                onClick={handleExport}
                disabled={!itinerary}
                className="rounded-2xl bg-[var(--accent-2)] px-4 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                复制 Markdown
              </button>
            </div>
          </div>

          {error ? (
            <div className="mt-5 rounded-2xl border border-[#e7c4b7] bg-[#fff4ef] px-4 py-3 text-sm text-[#9d3d1f]">
              {error}
            </div>
          ) : null}

          {copyMessage ? (
            <div className="mt-5 rounded-2xl border border-[#c8ddd7] bg-[#eff8f5] px-4 py-3 text-sm text-[#166357]">
              {copyMessage}
            </div>
          ) : null}

          {!itinerary ? (
            <div className="mt-6 grid gap-4 lg:grid-cols-3">
              {[
                {
                  title: "1. 输入需求",
                  detail: "填写目的地、日期、预算和偏好，保留一套默认 demo 场景，方便你快速验证。",
                },
                {
                  title: "2. 生成初版",
                  detail: "服务端优先调用 DeepSeek；如果没配置 Key，会自动返回本地演示行程。",
                },
                {
                  title: "3. 继续对话",
                  detail: "通过自然语言修改预算、节奏和重点活动，右侧结果面板会持续更新。",
                },
              ].map((item) => (
                <article
                  key={item.title}
                  className="rounded-[28px] border border-[var(--border)] bg-white/80 p-5"
                >
                  <h3 className="text-lg font-semibold text-[var(--foreground)]">{item.title}</h3>
                  <p className="mt-3 text-sm leading-7 text-[var(--muted)]">{item.detail}</p>
                </article>
              ))}
            </div>
          ) : (
            <div className="mt-6 space-y-6">
              <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
                <article className="rounded-[28px] border border-[var(--border)] bg-white/80 p-5">
                  <h3 className="text-lg font-semibold text-[var(--foreground)]">行程概览</h3>
                  <div className="mt-4 grid gap-3 sm:grid-cols-3">
                    <div className="rounded-2xl bg-[var(--surface)] px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.18em] text-[var(--muted)]">目的地</p>
                      <p className="mt-2 text-base font-semibold text-[var(--foreground)]">
                        {itinerary.tripSummary.destination}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[var(--surface)] px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.18em] text-[var(--muted)]">总天数</p>
                      <p className="mt-2 text-base font-semibold text-[var(--foreground)]">
                        {itinerary.tripSummary.totalDays} 天
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[var(--surface)] px-4 py-3">
                      <p className="text-xs uppercase tracking-[0.18em] text-[var(--muted)]">节奏</p>
                      <p className="mt-2 text-base font-semibold text-[var(--foreground)]">
                        {itinerary.tripSummary.pace}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    {itinerary.tripSummary.travelStyle.map((style) => (
                      <span
                        key={style}
                        className="rounded-full bg-[var(--accent)]/10 px-3 py-2 text-xs font-medium text-[var(--accent)]"
                      >
                        {style}
                      </span>
                    ))}
                  </div>
                </article>

                <article className="rounded-[28px] border border-[var(--border)] bg-white/80 p-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-semibold text-[var(--foreground)]">预算拆分</h3>
                    <span className="text-xs text-[var(--muted)]">估算范围</span>
                  </div>
                  <div className="mt-4 space-y-3 text-sm text-[var(--foreground)]">
                    {[
                      ["总预算", itinerary.budget.totalEstimate],
                      ["住宿", itinerary.budget.accommodation],
                      ["交通", itinerary.budget.transport],
                      ["餐饮", itinerary.budget.food],
                      ["门票", itinerary.budget.tickets],
                      ["其他", itinerary.budget.miscellaneous],
                    ].map(([label, value]) => (
                      <div
                        key={label}
                        className="flex items-center justify-between rounded-2xl bg-[var(--surface)] px-4 py-3"
                      >
                        <span className="text-[var(--muted)]">{label}</span>
                        <span className="font-semibold">{value}</span>
                      </div>
                    ))}
                  </div>
                </article>
              </div>

              <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
                <div className="space-y-4">
                  {itinerary.dailyPlans.map((plan) => (
                    <article
                      key={`${plan.day}-${plan.date}`}
                      className="rounded-[28px] border border-[var(--border)] bg-white/80 p-5"
                    >
                      <div className="flex flex-col gap-3 border-b border-[var(--border)] pb-4 sm:flex-row sm:items-end sm:justify-between">
                        <div>
                          <p className="text-xs font-semibold tracking-[0.18em] text-[var(--muted)] uppercase">
                            Day {plan.day} · {formatDateLabel(plan.date)}
                          </p>
                          <h3 className="mt-2 text-xl font-semibold text-[var(--foreground)]">{plan.theme}</h3>
                        </div>
                        <span className="rounded-full bg-[var(--accent-2)]/12 px-3 py-2 text-xs font-semibold text-[var(--accent-2)]">
                          {plan.estimatedCost}
                        </span>
                      </div>

                      <div className="mt-4 grid gap-4 lg:grid-cols-3">
                        {[
                          ["上午", plan.morning],
                          ["下午", plan.afternoon],
                          ["晚上", plan.evening],
                        ].map(([label, items]) => (
                          <div key={label as string} className="rounded-2xl bg-[var(--surface)] p-4">
                            <p className="text-sm font-semibold text-[var(--foreground)]">{label as string}</p>
                            <ul className="mt-3 space-y-2 text-sm leading-7 text-[var(--muted)]">
                              {(items as string[]).map((item) => (
                                <li key={item} className="ml-4 list-disc">
                                  {item}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>

                      <div className="mt-4 grid gap-4 lg:grid-cols-2">
                        <div className="rounded-2xl bg-[var(--surface)] p-4">
                          <p className="text-sm font-semibold text-[var(--foreground)]">餐饮建议</p>
                          <ul className="mt-3 space-y-2 text-sm leading-7 text-[var(--muted)]">
                            {plan.meals.map((meal) => (
                              <li key={meal} className="ml-4 list-disc">
                                {meal}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="rounded-2xl bg-[var(--surface)] p-4">
                          <p className="text-sm font-semibold text-[var(--foreground)]">交通建议</p>
                          <ul className="mt-3 space-y-2 text-sm leading-7 text-[var(--muted)]">
                            {plan.transport.map((transport) => (
                              <li key={transport} className="ml-4 list-disc">
                                {transport}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>

                <aside className="space-y-4">
                  <article className="rounded-[28px] border border-[var(--border)] bg-white/80 p-5">
                    <h3 className="text-lg font-semibold text-[var(--foreground)]">提示</h3>
                    <ul className="mt-4 space-y-3 text-sm leading-7 text-[var(--muted)]">
                      {itinerary.tips.map((tip) => (
                        <li key={tip} className="ml-4 list-disc">
                          {tip}
                        </li>
                      ))}
                    </ul>
                  </article>

                  <article className="rounded-[28px] border border-[var(--border)] bg-white/80 p-5">
                    <h3 className="text-lg font-semibold text-[var(--foreground)]">假设说明</h3>
                    <ul className="mt-4 space-y-3 text-sm leading-7 text-[var(--muted)]">
                      {itinerary.assumptions.map((assumption) => (
                        <li key={assumption} className="ml-4 list-disc">
                          {assumption}
                        </li>
                      ))}
                    </ul>
                  </article>
                </aside>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
