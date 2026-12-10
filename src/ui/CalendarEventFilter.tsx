import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { CityEventOption, CityMaterialItem } from "../contracts/composer.ts";
import { toDateKey } from "./AssetGrid.tsx";
import type { Locale, MessageKey } from "./i18n.ts";

export type DatePreset = "all" | "7d" | "month";

export interface CalendarEventFilterProps {
  readonly locale: Locale;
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
    return best || Date.now();
  }, [materials]);

  const initialDate = useMemo(() => new Date(latestTs), [latestTs]);
  const [openPop, setOpenPop] = useState<"calendar" | "event" | null>(null);
  const [calYear, setCalYear] = useState<number>(() => initialDate.getFullYear());
  const [calMonth, setCalMonth] = useState<number>(() => initialDate.getMonth());
  const [eventSearch, setEventSearch] = useState<string>("");
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (ev: MouseEvent): void => {
      if (wrapRef.current && ev.target instanceof Node && !wrapRef.current.contains(ev.target)) {
        setOpenPop(null);
      }
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") setOpenPop(null);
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
    return map;
  }, [materials]);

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

  const dateActive = selectedDate !== "all" || datePreset !== "all";
  const datePillText =
    selectedDate !== "all"
      ? selectedDate.slice(5).replace("-", "/")
      : datePreset === "7d"
        ? t("cal.last7d")
        : datePreset === "month"
          ? t("cal.thisMonth")
          : t("hub.browseByCalendar");

  const activeEvent = events.find((e) => e.id === selectedEventId);
  const filteredEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    if (!q) return events;
    return events.filter((e) => `${e.title} ${e.place ?? ""}`.toLowerCase().includes(q));
  }, [eventSearch, events]);

  const selectedDateEvent = useMemo(() => {
    if (selectedDate === "all") return undefined;
    return events.find((e) => toDateKey(e.at) === selectedDate);
  }, [events, selectedDate]);

  return (
    <div ref={wrapRef} className="zp-filter-right">
      <div className="zp-pop-anchor">
        <button
          type="button"
          className={`zp-filter-pill ${dateActive || openPop === "calendar" ? "on" : ""}`}
          onClick={() => setOpenPop((p) => (p === "calendar" ? null : "calendar"))}
        >
          <span>{datePillText}</span>
          {dateActive ? (
            <span
              className="zp-pill-x"
              onClick={(ev) => {
                ev.stopPropagation();
                onSelectDate("all");
                onChangeDatePreset("all");
                setOpenPop(null);
              }}
            >
              ×
            </span>
          ) : (
            <span>▾</span>
          )}
        </button>

        {openPop === "calendar" ? (
          <div className="zp-popover">
            <div className="zp-pop-presets">
              <button
                type="button"
                className={`zp-preset-btn ${selectedDate === "all" && datePreset === "all" ? "on" : ""}`}
                onClick={() => {
                  onSelectDate("all");
                  onChangeDatePreset("all");
                  setOpenPop(null);
                }}
              >
                {t("cal.all")}
              </button>
              <button
                type="button"
                className={`zp-preset-btn ${selectedDate === "all" && datePreset === "7d" ? "on" : ""}`}
                onClick={() => {
                  onSelectDate("all");
                  onChangeDatePreset("7d");
                  setOpenPop(null);
                }}
              >
                {t("cal.last7d")}
              </button>
              <button
                type="button"
                className={`zp-preset-btn ${selectedDate === "all" && datePreset === "month" ? "on" : ""}`}
                onClick={() => {
                  onSelectDate("all");
                  onChangeDatePreset("month");
                  setOpenPop(null);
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
                        setOpenPop(null);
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

            <div className="zp-cal-foot">
              <span>{selectedDateEvent ? selectedDateEvent.title : t("cal.dotHint")}</span>
              {dateActive ? (
                <button
                  type="button"
                  className="zp-link-btn"
                  style={{ minHeight: 32, padding: "0 4px" }}
                  onClick={() => {
                    onSelectDate("all");
                    onChangeDatePreset("all");
                    setOpenPop(null);
                  }}
                >
                  {t("hub.clearPick")}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      <div className="zp-pop-anchor">
        <button
          type="button"
          className={`zp-filter-pill ${activeEvent || openPop === "event" ? "on" : ""}`}
          onClick={() => setOpenPop((p) => (p === "event" ? null : "event"))}
        >
          <span>{activeEvent ? activeEvent.title : t("hub.browseByEvent")}</span>
          {activeEvent ? (
            <span
              className="zp-pill-x"
              onClick={(ev) => {
                ev.stopPropagation();
                onSelectEvent("all");
                setOpenPop(null);
              }}
            >
              ×
            </span>
          ) : (
            <span>▾</span>
          )}
        </button>

        {openPop === "event" ? (
          <div className="zp-popover">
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
                className={`zp-ev-row ${selectedEventId === "all" ? "on" : ""}`}
                onClick={() => {
                  onSelectEvent("all");
                  setOpenPop(null);
                }}
              >
                <div>
                  <div className="zp-ev-name">{t("hub.allEvents")}</div>
                  <div className="zp-ev-date">{t("cal.allEventsSub")}</div>
                </div>
                <span className="zp-ev-cnt">{materials.length}</span>
              </button>
              {filteredEvents.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  className={`zp-ev-row ${selectedEventId === ev.id ? "on" : ""}`}
                  onClick={() => {
                    onSelectEvent(ev.id);
                    setOpenPop(null);
                  }}
                >
                  <div>
                    <div className="zp-ev-name">{ev.title}</div>
                    <div className="zp-ev-date">
                      {[formatEventDate(ev.at), ev.place].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <span className="zp-ev-cnt">{eventCounts.get(ev.id) ?? 0}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
