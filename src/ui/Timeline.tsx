import { useCallback, useEffect, useRef, useState } from 'react';
import { PROPERTY_META, type Track } from '../model/types';
import { useEditor } from '../state/store';
import { usePlayback } from '../state/playback';
import { easingId } from './easing';

const LABEL_WIDTH = 210;

function niceStep(duration: number): number {
  const candidates = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30];
  for (const c of candidates) {
    if (duration / c <= 12) return c;
  }
  return 30;
}

export function Timeline() {
  const doc = useEditor((s) => s.doc);
  const selectedTrackId = useEditor((s) => s.selectedTrackId);
  const selectedKeyframeId = useEditor((s) => s.selectedKeyframeId);
  const autoKey = useEditor((s) => s.autoKey);
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const setTime = usePlayback((s) => s.setTime);

  const [zoom, setZoom] = useState(1);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [viewportW, setViewportW] = useState(0);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setViewportW(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const laneW = Math.max(240, (Math.max(viewportW, 480) - LABEL_WIDTH) * zoom);
  const rowStyle = { gridTemplateColumns: `${LABEL_WIDTH}px ${laneW}px` };

  const allKeyTimes = useCallback(() => {
    const set = new Set<number>();
    for (const t of useEditor.getState().doc.tracks) {
      for (const k of t.keyframes) set.add(Math.round(k.time * 1000) / 1000);
    }
    return [...set].sort((a, b) => a - b);
  }, []);

  const jumpKeyframe = (dir: -1 | 1) => {
    const times = allKeyTimes();
    const now = usePlayback.getState().time;
    if (dir < 0) {
      const prev = [...times].reverse().find((t) => t < now - 0.01);
      setTime(prev ?? 0);
    } else {
      const next = times.find((t) => t > now + 0.01);
      setTime(next ?? useEditor.getState().doc.duration);
    }
  };

  const seekFromEvent = useCallback(
    (clientX: number, lane: HTMLElement) => {
      const rect = lane.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      setTime(ratio * useEditor.getState().doc.duration);
    },
    [setTime],
  );

  const startScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const lane = e.currentTarget;
    lane.setPointerCapture(e.pointerId);
    seekFromEvent(e.clientX, lane);
    const onMove = (ev: PointerEvent) => seekFromEvent(ev.clientX, lane);
    const onUp = () => {
      lane.removeEventListener('pointermove', onMove);
      lane.removeEventListener('pointerup', onUp);
    };
    lane.addEventListener('pointermove', onMove);
    lane.addEventListener('pointerup', onUp);
  };

  const step = niceStep(doc.duration);
  const ticks: { t: number; major: boolean }[] = [];
  for (let t = 0; t <= doc.duration + 1e-6; t += step / 2) {
    const rounded = Math.round(t * 1000) / 1000;
    const isMajor = Math.abs(rounded / step - Math.round(rounded / step)) < 1e-3;
    ticks.push({ t: Math.min(rounded, doc.duration), major: isMajor });
  }

  const progressPct = doc.duration > 0 ? Math.min(100, (time / doc.duration) * 100) : 0;

  const addKeyframeAtPlayhead = (track: Track) => {
    useEditor.getState().addKeyframe(track.id, time);
  };

  return (
    <section className="timeline" style={{ ['--label-w' as string]: `${LABEL_WIDTH}px` }}>
      <div className="timeline-head">
        <button className="tbtn" onClick={() => usePlayback.getState().stop()} title="Back to start">
          ⏮
        </button>
        <button className="tbtn primary" onClick={() => usePlayback.getState().toggle()} title="Play / pause (Space)">
          {playing ? '❚❚' : '▶'}
        </button>
        <button className="tbtn" onClick={() => jumpKeyframe(-1)} title="Previous keyframe (all tracks)">
          ⏴
        </button>
        <button className="tbtn" onClick={() => jumpKeyframe(1)} title="Next keyframe (all tracks)">
          ⏵
        </button>
        <span className="time-readout">
          {time.toFixed(2)} <span className="dim">/ {doc.duration.toFixed(2)} s</span>
        </span>
        <button
          className={`tbtn auto-key-btn ${autoKey ? 'active' : ''}`}
          onClick={() => useEditor.getState().toggleAutoKey()}
          title="Auto-key: edit properti/transform di playhead untuk membuat atau memperbarui keyframe"
        >
          ● Auto-key
        </button>
        <label className="tl-check" title="Loop playback and exported SVG">
          <input
            type="checkbox"
            checked={doc.loop}
            onChange={(e) => useEditor.getState().setDocSettings({ loop: e.target.checked })}
          />
          Loop
        </label>
        <label className="tl-zoom" title="Timeline zoom (horizontal scroll)">
          <span>Zoom</span>
          <input
            type="range"
            min={0.5}
            max={4}
            step={0.25}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
          <span className="tl-zoom-val">{zoom.toFixed(2)}×</span>
        </label>
        <span className="spacer" />
        <span className="tl-hint">Seret playhead · klik-2 lane tambah keyframe · Delete hapus keyframe · K keyframe semua track</span>
      </div>

      <div className="tl-scroll" ref={scrollRef}>
        {/* Ruler row */}
        <div className="tl-row tl-ruler-row" style={rowStyle}>
          <div className="tl-label tl-corner">Tracks</div>
          <div className="tl-lane-ruler" onPointerDown={startScrub}>
            {ticks.map((tick, i) => (
              <div
                key={i}
                className={`tick ${tick.major ? 'major' : 'minor'}`}
                style={{ left: `${(tick.t / doc.duration) * 100}%` }}
              >
                {tick.major && <span className="tick-label">{formatTick(tick.t)}</span>}
              </div>
            ))}
            <div className="playhead-cap" style={{ left: `${progressPct}%` }} />
          </div>
        </div>

        {!doc.tracks.length && (
          <div className="tl-empty">
            Belum ada track animasi. Pilih elemen, lalu klik tombol <span className="kf-diamond" /> pada properti di panel kanan
            untuk mulai menganimasikan.
          </div>
        )}

        {doc.tracks.map((track) => {
          const el = doc.elements.find((e) => e.id === track.elementId);
          const isSelectedTrack = selectedTrackId === track.id;
          const trackOn = track.enabled !== false;
          return (
            <div className={`tl-row ${isSelectedTrack ? 'selected' : ''} ${trackOn ? '' : 'track-off'}`} key={track.id} style={rowStyle}>
              <div
                className="tl-label tl-track-label"
                onClick={() => {
                  const store = useEditor.getState();
                  store.select([track.elementId]);
                  store.selectTrack(track.id, null);
                }}
                title="Pilih track"
              >
                <button
                  className={`tl-enable-track ${trackOn ? 'on' : ''}`}
                  title={trackOn ? 'Track aktif — klik untuk menonaktifkan (preview & ekspor)' : 'Track nonaktif — klik untuk mengaktifkan'}
                  onClick={(e) => {
                    e.stopPropagation();
                    useEditor.getState().toggleTrackEnabled(track.id);
                  }}
                >
                  {trackOn ? '●' : '○'}
                </button>
                <span className="tl-el-name">{el?.name ?? '(deleted)'}</span>
                <span className="tl-prop-name">{PROPERTY_META[track.property].label}</span>
                <button
                  className="tl-add-kf"
                  title="Tambah keyframe di playhead"
                  onClick={(e) => {
                    e.stopPropagation();
                    addKeyframeAtPlayhead(track);
                  }}
                >
                  ◆+
                </button>
                <button
                  className="tl-remove-track"
                  title="Hapus track"
                  onClick={(e) => {
                    e.stopPropagation();
                    useEditor.getState().removeTrack(track.id);
                  }}
                >
                  ×
                </button>
              </div>
              <TrackLane
                track={track}
                duration={doc.duration}
                selectedKeyframeId={selectedKeyframeId}
                selectedTrackId={selectedTrackId}
                progressPct={progressPct}
                seekFromEvent={seekFromEvent}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function TrackLane({
  track,
  duration,
  selectedKeyframeId,
  selectedTrackId,
  progressPct,
  seekFromEvent,
}: {
  track: Track;
  duration: number;
  selectedKeyframeId: string | null;
  selectedTrackId: string | null;
  progressPct: number;
  seekFromEvent: (clientX: number, lane: HTMLElement) => void;
}) {
  const laneRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const onLanePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const lane = e.currentTarget;
    lane.setPointerCapture(e.pointerId);
    seekFromEvent(e.clientX, lane);
    const onMove = (ev: PointerEvent) => seekFromEvent(ev.clientX, lane);
    const onUp = () => {
      lane.removeEventListener('pointermove', onMove);
      lane.removeEventListener('pointerup', onUp);
    };
    lane.addEventListener('pointermove', onMove);
    lane.addEventListener('pointerup', onUp);
  };

  const onLaneDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const lane = laneRef.current;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const store = useEditor.getState();
    store.select([track.elementId]);
    store.selectTrack(track.id, null);
    store.addKeyframe(track.id, ratio * duration);
  };

  const startKeyframeDrag = (e: React.PointerEvent<HTMLDivElement>, kfId: string) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const lane = laneRef.current;
    if (!lane) return;
    const store = useEditor.getState();
    store.select([track.elementId]);
    store.selectTrack(track.id, kfId);
    store.pushHistory();
    draggingRef.current = true;
    const onMove = (ev: PointerEvent) => {
      if (!draggingRef.current) return;
      const rect = lane.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
      let t = ratio * duration;
      // Magnetic snap to the playhead and neighbouring keyframes.
      const threshold = (6 / Math.max(1, rect.width)) * duration;
      const candidates = [
        usePlayback.getState().time,
        ...track.keyframes.filter((k) => k.id !== kfId).map((k) => k.time),
      ];
      let best = t;
      let bestDist = threshold;
      for (const c of candidates) {
        const d = Math.abs(c - t);
        if (d < bestDist) {
          best = c;
          bestDist = d;
        }
      }
      t = best;
      useEditor.getState().updateKeyframe(track.id, kfId, { time: Math.round(t * 1000) / 1000 }, false);
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const sorted = [...track.keyframes].sort((a, b) => a.time - b.time);

  return (
    <div
      className="tl-lane"
      ref={laneRef}
      onPointerDown={onLanePointerDown}
      onDoubleClick={onLaneDoubleClick}
      title="Klik untuk seek · klik-2 untuk menambah keyframe"
    >
      {sorted.slice(0, -1).map((kf, i) => {
        const next = sorted[i + 1];
        const left = (kf.time / duration) * 100;
        const width = ((next.time - kf.time) / duration) * 100;
        return (
          <div
            key={`seg-${kf.id}`}
            className={`tl-segment  ${selectedTrackId === track.id ? 'selected' : ''}`}
            style={{ left: `${left}%`, width: `${width}%` }}
            title={`${easingId(kf.easing)}`}
          />
        );
      })}
      {sorted.map((kf) => {
        const selected = selectedKeyframeId === kf.id && selectedTrackId === track.id;
        return (
          <div
            key={kf.id}
            className={`tl-kf ${selected ? 'selected' : ''}`}
            style={{ left: `${(kf.time / duration) * 100}%` }}
            onPointerDown={(e) => {
              e.stopPropagation();
              startKeyframeDrag(e, kf.id);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            title={`${kf.time.toFixed(2)}s · ${String(kf.value).slice(0, 24)} · ${easingId(kf.easing)}`}
          >
            <span className="tl-kf-diamond" />
          </div>
        );
      })}
      <div className="tl-playhead-line" style={{ left: `${progressPct}%` }} />
    </div>
  );
}

function formatTick(t: number): string {
  if (Math.abs(t - Math.round(t)) < 1e-6) return `${Math.round(t)}s`;
  return `${Number(t.toFixed(2))}s`;
}
