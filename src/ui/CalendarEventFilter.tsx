import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { CityEventOption, CityMaterialItem } from "../contracts/composer.ts";
import { toDateKey } from "./AssetGrid.tsx";
import type { Locale, MessageKey } from "./i18n.ts";

export type DatePreset = "all" | "7d" | "month";

export interface CalendarEventFilterProps {
  readonly locale: Locale;
  readonly compact?: boolean;
  readonly materials: readonly CityMaterialItem[];
  readonly events: readonly CityEventOption[];
  readonly datePreset: DatePreset;
  readonly selectedDate: string;
  readonly selectedEventId: string;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string | number>>) => string;
  readonly onChangeDatePreset: (preset: DatePreset) => void;
  readonly onSelectDate: (dateKey: string) => void;
  readonly onSelectEvent: (eventId: string) => void;
}

function formatMonthTitle(year: number, monthIndex: number, locale: Locale): string {
  if (locale === "zh-Hans") return `${year} 年 ${monthIndex + 1} 月`;
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[monthIndex] ?? ""} ${year}`;
}

function formatEventDate(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}

export function matchMaterialDateFilter(
  ts: number | undefined,
  selectedDate: string,
  datePreset: DatePreset,
  nowMs = Date.now(),
): boolean {
  if (selectedDate !== "all") {
    return toDateKey(ts) === selectedDate;
  }
  if (datePreset === "all") return true;
  if (!ts) return false;
  if (datePreset === "7d") {
    return ts >= nowMs - 7 * 24 * 60 * 60 * 1000;
  }
  const now = new Date(nowMs);
  const d = new Date(ts);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

export function CalendarEventFilter(props: CalendarEventFilterProps): ReactNode {
  const {
    locale,
    compact = false,
    materials,
    events,
    datePreset,
    selectedDate,
    selectedEventId,
    t,
    onChangeDatePreset,
    onSelectDate,
    onSelectEvent,
  } = props;

  const latestTs = useMemo(() => {
    let best = 0;
    for (const m of materials) {
      if (m.at && m.at > best) best = m.at;
    }
    for (const ev of events) {
      if (ev.at && ev.at > best) best = ev.at;
    }
    return best || Date.now();
  }, [events, materials]);

  const initialDate = useMemo(() => new Date(latestTs), [latestTs]);
  const [open, setOpen] = useState<boolean>(false);
  const [calYear, setCalYear] = useState<number>(() => initialDate.getFullYear());
  const [calMonth, setCalMonth] = useState<number>(() => initialDate.getMonth());
  const [eventSearch, setEventSearch] = useState<string>("");
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const d = new Date(latestTs);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
  }, [latestTs]);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent): void => {
      if (wrapRef.current && ev.target instanceof Node && !wrapRef.current.contains(ev.target)) {
        setOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const dateCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of materials) {
      const k = toDateKey(m.at);
      if (k !== "undated") map.set(k, (map.get(k) ?? 0) + 1);
    }
    for (const ev of events) {
      const k = toDateKey(ev.at);
      if (k !== "undated" && !map.has(k)) map.set(k, 1);
    }
    return map;
  }, [events, materials]);

  const eventCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of materials) {
      if (m.eventId) map.set(m.eventId, (map.get(m.eventId) ?? 0) + 1);
    }
    return map;
  }, [materials]);

  const firstDay = new Date(calYear, calMonth, 1);
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const weekdays = locale === "zh-Hans" ? ["一", "二", "三", "四", "五", "六", "日"] : ["M", "T", "W", "T", "F", "S", "S"];

  const activeEvent = events.find((e) => e.id === selectedEventId);
  const hasAnyFilter = selectedDate !== "all" || datePreset !== "all" || Boolean(activeEvent);

  const triggerLabel = useMemo(() => {
    const datePart =
      selectedDate !== "all"
        ? selectedDate.slice(5).replace("-", "/")
        : datePreset === "7d"
          ? t("cal.last7d")
          : datePreset === "month"
            ? t("cal.thisMonth")
            : "";
    if (activeEvent && datePart) return `${datePart} · ${activeEvent.title}`;
    if (activeEvent) return activeEvent.title;
    if (datePart) return datePart;
    return t("cal.unifiedBtn");
  }, [activeEvent, datePreset, selectedDate, t]);

  const filteredEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    return events.filter((e) => {
      if (selectedDate !== "all" && e.at > 0 && toDateKey(e.at) !== selectedDate) {
        const hasMatOnDate = materials.some((m) => m.eventId === e.id && toDateKey(m.at) === selectedDate);
        if (!hasMatOnDate) return false;
      }
      if (!q) return true;
      return `${e.title} ${e.place ?? ""} ${formatEventDate(e.at)}`.toLowerCase().includes(q);
    });
  }, [eventSearch, events, materials, selectedDate]);

  const clearAll = (): void => {
    onSelectDate("all");
    onChangeDatePreset("all");
    onSelectEvent("all");
  };

  return (
    <div ref={wrapRef} className="zp-pop-anchor">
      <div className="zp-cal-btn-group">
        <button
          type="button"
          className={`zp-filter-pill ${hasAnyFilter || open ? "on" : ""}`}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <rect x="2" y="3" width="12" height="11" rx="2" />
            <path d="M5 1.5v3M11 1.5v3M2 6.5h12" />
          </svg>
          <span className="zp-cal-pill-txt">{triggerLabel}</span>
          <span>▾</span>
        </button>
        {hasAnyFilter ? (
          <button
            type="button"
            className="zp-cal-clear-btn"
            aria-label={t("hub.clearPick")}
            onClick={(ev) => {
              ev.stopPropagation();
              clearAll();
              setOpen(false);
            }}
          >
            ×
          </button>
        ) : null}
      </div>

      {open ? (
        <div className={`zp-cal-dual-pop ${compact ? "compact" : ""}`}>
          <div className="zp-cal-pane">
            <div className="zp-pop-presets">
              <button
                type="button"
                className={`zp-preset-btn ${selectedDate === "all" && datePreset === "all" && !activeEvent ? "on" : ""}`}
                onClick={() => {
                  clearAll();
                  setOpen(false);
                }}
              >
                {t("cal.all")}
              </button>
              <button
                type="button"
                className={`zp-preset-btn ${selectedDate === "all" && datePreset === "7d" ? "on" : ""}`}
                onClick={() => {
                  onSelectDate("all");
                  onSelectEvent("all");
                  onChangeDatePreset("7d");
                  setOpen(false);
                }}
              >
                {t("cal.last7d")}
              </button>
              <button
                type="button"
                className={`zp-preset-btn ${selectedDate === "all" && datePreset === "month" ? "on" : ""}`}
                onClick={() => {
                  onSelectDate("all");
                  onSelectEvent("all");
                  onChangeDatePreset("month");
                  setOpen(false);
                }}
              >
                {t("cal.thisMonth")}
              </button>
            </div>

            <div className="zp-cal-head">
              <button
                type="button"
                className="zp-cal-nav"
                aria-label="Previous month"
                onClick={() => {
                  const next = new Date(calYear, calMonth - 1, 1);
                  setCalYear(next.getFullYear());
                  setCalMonth(next.getMonth());
                }}
              >
                ‹
              </button>
              <span className="zp-cal-month">{formatMonthTitle(calYear, calMonth, locale)}</span>
              <button
                type="button"
                className="zp-cal-nav"
                aria-label="Next month"
                onClick={() => {
                  const next = new Date(calYear, calMonth + 1, 1);
                  setCalYear(next.getFullYear());
                  setCalMonth(next.getMonth());
                }}
              >
                ›
              </button>
            </div>

            <div className="zp-cal-weekdays">
              {weekdays.map((w, idx) => (
                <span key={`${w}-${idx}`}>{w}</span>
              ))}
            </div>

            <div className="zp-cal-grid">
              {Array.from({ length: startOffset }).map((_, i) => (
                <span key={`pad-${i}`} className="zp-cal-cell" />
              ))}
              {Array.from({ length: daysInMonth }).map((_, idx) => {
                const day = idx + 1;
                const dk = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                const cnt = dateCounts.get(dk) ?? 0;
                const isSelected = selectedDate === dk;
                if (cnt > 0) {
                  return (
                    <button
                      key={dk}
                      type="button"
                      className={`zp-cal-cell has ${isSelected ? "on" : ""}`}
                      title={`${dk} (${cnt})`}
                      onClick={() => {
                        onSelectDate(isSelected ? "all" : dk);
                        onChangeDatePreset("all");
                        if (selectedEventId !== "all") onSelectEvent("all");
                      }}
                    >
                      <span>{day}</span>
                      <span className="zp-cal-dot" aria-hidden="true" />
                    </button>
                  );
                }
                return (
                  <span key={dk} className="zp-cal-cell">
                    {day}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="zp-cal-evs">
            <input
              className="zp-ev-search"
              type="search"
              value={eventSearch}
              onChange={(ev) => setEventSearch(ev.target.value)}
              placeholder={t("cal.searchEvent")}
            />
            <div className="zp-ev-list">
              <button
                type="button"
                className={`zp-ev-row ${selectedEventId === "all" && selectedDate === "all" ? "on" : ""}`}
                onClick={() => {
                  clearAll();
                  setOpen(false);
                }}
              >
                <div className="zp-ev-row-left">
                  <span className="zp-ev-dt-pill">{t("cal.all")}</span>
                  <span className="zp-ev-name">{t("hub.allEvents")}</span>
                </div>
                <span className="zp-ev-cnt">{materials.length}</span>
              </button>

              {filteredEvents.map((ev) => {
                const active = selectedEventId === ev.id;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    className={`zp-ev-row ${active ? "on" : ""}`}
                    onClick={() => {
                      onSelectEvent(active ? "all" : ev.id);
                      setOpen(false);
                    }}
                  >
                    <div className="zp-ev-row-left">
                      {ev.at ? <span className="zp-ev-dt-pill">{formatEventDate(ev.at)}</span> : null}
                      <div style={{ minWidth: 0 }}>
                        <div className="zp-ev-name">{ev.title}</div>
                        {ev.place ? <div className="zp-ev-date">{ev.place}</div> : null}
                      </div>
                    </div>
                    <span className="zp-ev-cnt">{eventCounts.get(ev.id) ?? 0}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
