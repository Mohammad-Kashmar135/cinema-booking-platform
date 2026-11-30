import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { localized, money } from '../lib/format';
import type { MapLevel, MapSeat, SeatMap as SeatMapData } from '../lib/types';

/** Ground Floor rows are drawn as groups of 9 seats with an aisle after each group (10 groups × 9 = 90). */
const GROUND_GROUP_SIZE = 9;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

interface Props {
  map: SeatMapData;
  selected: Set<string>;
  onToggle: (seat: MapSeat, level: MapLevel) => void;
  disabled?: boolean;
  /** Seat ids that belong to the viewer's own pending hold — shown as selected rather than held. */
  ownHeld?: Set<string>;
}

/**
 * Auditorium view: levels are chosen first (Ground Floor / Balcony), then the rows or sections
 * of that level are drawn under the screen. Selection is kept across levels.
 */
export function SeatMap({ map, selected, onToggle, disabled, ownHeld }: Props) {
  const { t } = useTranslation();
  const [levelId, setLevelId] = useState<string>(map.levels[0]?.id);
  const level = map.levels.find((l) => l.id === levelId) ?? map.levels[0];
  // Ground Floor's A/B/C sections are large (90 seats each), so only one is shown at a time —
  // pick a section to see its seats, same gesture as picking Ground Floor / Balcony above.
  const [sectionCode, setSectionCode] = useState<string | undefined>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const [seatSize, setSeatSize] = useState(20);
  const [zoom, setZoom] = useState(1);

  const minPrice = useMemo(() => Math.min(...map.levels.flatMap((l) => l.sections.flatMap((s) => s.seats.map((x) => x.price)))), [map]);

  // Default to the first section (A) whenever the level changes, including on first render.
  useEffect(() => {
    setSectionCode(level?.code === 'GROUND' ? level.sections[0]?.code : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levelId]);

  // Fit the widest row of the current level into the available width (then allow zooming).
  useEffect(() => {
    const el = scroller.current;
    if (!el || !level) return;
    // Ground Floor rows are now drawn 9 seats at a time (stacked, like the Balcony), so sizing
    // only ever has to fit a single group of 9 — not the section's full 90 seats — and there is
    // no side-by-side aisle to account for any more.
    const widest = level.code === 'GROUND' ? GROUND_GROUP_SIZE : Math.max(...level.sections.map((s) => s.seats.length));
    const fit = () => {
      const width = el.clientWidth - 110; // two row labels (2.6rem each) + flex gaps
      // On small screens seats never shrink below a comfortably tappable size; the row scrolls
      // horizontally instead (the container below has overflow-x: auto).
      const small = window.innerWidth <= 480;
      const min = small ? 28 : 11;
      const max = small ? 34 : 26;
      setSeatSize(Math.max(min, Math.min(max, Math.floor(width / widest) - 3)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [level]);

  // Two-finger pinch zooms the seat map on touch devices; the scroller still pans normally with one finger.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let startDist = 0;
    let startZoom = 1;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        startDist = dist(e.touches);
        startZoom = zoom;
      }
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && startDist > 0) {
        e.preventDefault();
        setZoom(Math.max(0.7, Math.min(2, startZoom * (dist(e.touches) / startDist))));
      }
    };
    const onEnd = () => {
      startDist = 0;
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [zoom]);

  const statsFor = (seats: MapSeat[]) => {
    const prices = seats.map((s) => s.price);
    const picked = seats.filter((s) => selected.has(s.id)).length;
    return {
      available: seats.filter((s) => s.state === 'AVAILABLE').length,
      total: seats.length,
      min: Math.min(...prices),
      max: Math.max(...prices),
      picked,
    };
  };
  const stats = (l: MapLevel) => statsFor(l.sections.flatMap((s) => s.seats));

  if (!level) return null;
  const size = Math.round(seatSize * zoom);
  const grouped = level.code === 'GROUND';
  const activeSection = grouped ? (level.sections.find((s) => s.code === sectionCode) ?? level.sections[0]) : undefined;
  const visibleSections = grouped ? (activeSection ? [activeSection] : []) : level.sections;

  return (
    <div className="auditorium">
      <div className="level-picker" role="group" aria-label={t('seats.chooseLevel')}>
        {map.levels.map((l) => {
          const s = stats(l);
          return (
            <button key={l.id} className="level-card" aria-pressed={l.id === level.id} onClick={() => setLevelId(l.id)}>
              <strong>{localized(l, 'name')}</strong>
              <span className="muted">
                {t('seats.availableOf', { available: s.available, total: s.total })}
              </span>
              <span className="muted">{s.min === s.max ? money(s.min) : `${money(s.min)} – ${money(s.max)}`}</span>
              {s.picked > 0 && <span className="badge warn">{t('seats.pickedHere', { count: s.picked })}</span>}
            </button>
          );
        })}
      </div>

      <div className="row between" style={{ marginBlockEnd: '0.5rem' }}>
        <h3 style={{ margin: 0 }}>{localized(level, 'name')}</h3>
        <div className="seat-zoom" role="group" aria-label={t('seats.zoom')}>
          <button className="btn sm" onClick={() => setZoom((z) => Math.max(0.7, z - 0.15))} aria-label={t('seats.zoomOut')}>
            −
          </button>
          <button className="btn sm" onClick={() => setZoom((z) => Math.min(2, z + 0.15))} aria-label={t('seats.zoomIn')}>
            +
          </button>
        </div>
      </div>

      {level.code === 'GROUND' ? (
        <div className="screen-arc">{t('seats.screen')}</div>
      ) : (
        <p className="muted" style={{ textAlign: 'center', margin: '0 auto 1rem' }}>
          {t('seats.balconyNote')}
        </p>
      )}

      {grouped && (
        <div className="level-picker section-picker" role="group" aria-label={t('seats.chooseSection')}>
          {level.sections.map((section) => {
            const s = statsFor(section.seats);
            return (
              <button key={section.id} className="level-card" aria-pressed={section.code === activeSection?.code} onClick={() => setSectionCode(section.code)}>
                <strong>{localized(section, 'name') || section.code}</strong>
                <span className="muted">{t('seats.availableOf', { available: s.available, total: s.total })}</span>
                {s.picked > 0 && <span className="badge warn">{t('seats.pickedHere', { count: s.picked })}</span>}
              </button>
            );
          })}
        </div>
      )}

      <div ref={scroller} className={`seat-scroller ${level.code === 'BALCONY' ? 'balcony-rail' : ''}`}>
        <div className="seat-rows" style={{ ['--seat-size' as string]: `${size}px` }}>
          {visibleSections.flatMap((section, i) =>
            // Ground Floor: each section's 90 seats are drawn as 10 stacked rows of 9, exactly
            // like the Balcony's own D1/D2/D3 rows — never one 90-wide row needing to scroll.
            (grouped ? chunk(section.seats, GROUND_GROUP_SIZE) : [section.seats]).map((group, gi) => (
              <div key={`${section.id}-${gi}`} className={`seat-row ${i > 0 && gi === 0 ? 'aisle-before' : ''}`}>
                <span className="row-label">{section.code}</span>
                <div className="seats" role="group" aria-label={grouped ? `${section.code} · ${t('seats.group', { n: gi + 1 })}` : localized(section, 'name')}>
                  {group.map((seat) => {
                    const mine = ownHeld?.has(seat.id);
                    const isSelected = selected.has(seat.id);
                    const state = isSelected ? 'selected' : mine ? 'selected' : seat.state.toLowerCase();
                    const clickable = !disabled && (seat.state === 'AVAILABLE' || isSelected || mine);
                    return (
                      <button
                        key={seat.id}
                        type="button"
                        className={`seat ${state} ${seat.price > minPrice ? 'premium' : ''}`}
                        disabled={!clickable}
                        aria-pressed={isSelected}
                        aria-label={t('seats.seatLabel', { label: seat.label, price: money(seat.price), state: t(`seatState.${isSelected ? 'SELECTED' : seat.state}`) })}
                        title={`${seat.label} · ${money(seat.price)}`}
                        onClick={() => onToggle(seat, level)}
                      >
                        {seat.number}
                      </button>
                    );
                  })}
                </div>
                <span className="row-label">{section.code}</span>
              </div>
            )),
          )}
        </div>
      </div>

      <div className="legend">
        <span>
          <i className="seat available" /> {t('seatState.AVAILABLE')}
        </span>
        <span>
          <i className="seat selected" /> {t('seatState.SELECTED')}
        </span>
        <span>
          <i className="seat held" /> {t('seatState.HELD')}
        </span>
        <span>
          <i className="seat sold" /> {t('seatState.SOLD')}
        </span>
        <span>
          <i className="seat blocked" /> {t('seatState.BLOCKED')}
        </span>
      </div>
    </div>
  );
}
