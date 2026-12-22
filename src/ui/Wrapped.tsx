// "Your season, wrapped": the year's cards to flip through and share, and the
// card on Today that opens them, with what you've picked this year.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { todayIso } from '../model/ids';
import type { Garden, Plant } from '../model/types';
import { fileSafe, posterFile } from '../share/poster';
import { drawWrappedCard, seasonStats, seasonsWorth, seasonYear, wrappedCards } from '../share/wrapped';
import { photoUrl } from '../storage/photos';
import { useKitchen } from './Kitchen';
import { harvestWorth } from '../kitchen/recipes';
import { canShareFiles, download } from './ShareDialog';

export function WrappedDialog({ garden, plantOf, known, close }: { garden: Garden; plantOf: (id: string) => Plant; known: (id: string) => boolean; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const year = seasonYear(todayIso());
  const kitchen = useKitchen();
  const cards = useMemo(
    () => wrappedCards(seasonStats(garden, year, known, (id) => plantOf(id).category === 'weed'), garden.name, (id) => plantOf(id).commonName, kitchen ? harvestWorth(garden, kitchen, year, plantOf).pounds : 0),
    [garden, year, kitchen],
  );
  const [i, setI] = useState(0);
  const card = cards[i];

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !card) return;
    if (!card.photo) return drawWrappedCard(c, card, i, cards.length);
    let live = true;
    photoUrl(card.photo).then((url) => {
      if (!live) return;
      if (!url) return drawWrappedCard(c, { ...card, big: '', line: card.line }, i, cards.length);
      const img = new Image();
      img.onload = () => live && drawWrappedCard(c, card, i, cards.length, img);
      img.src = url;
    });
    return () => {
      live = false;
    };
  }, [i, card]);

  const share = async () => {
    if (!canvas.current) return;
    const file = await posterFile(canvas.current, fileSafe(`${garden.name} ${year} ${i + 1}`));
    if (canShareFiles('image/png')) {
      try {
        await navigator.share({ files: [file], title: `${garden.name}, ${year}` });
      } catch (e) {
        if ((e as Error).name !== 'AbortError') download(file);
      }
    } else download(file);
  };

  return (
    <dialog ref={ref} class="dialog wrapped-dialog" aria-labelledby="wrapped-title" onClose={close}>
      <div class="dialog-body">
        <h2 id="wrapped-title" class="title">
          Your {year} season
        </h2>
        {!card ? (
          <p class="muted">Nothing to look back on yet: mark what you sow, plant and pick, and your year comes together here.</p>
        ) : (
          <>
            <canvas ref={canvas} class="wrapped-card" width={1080} height={1920} role="img" aria-label={`${card.eyebrow}: ${card.big} ${card.line}`} />
            <div class="button-row wrapped-nav">
              <button type="button" class="btn" disabled={i === 0} onClick={() => setI(i - 1)}>
                Back
              </button>
              <span class="muted small">
                {i + 1} of {cards.length}
              </span>
              <button type="button" class="btn" disabled={i === cards.length - 1} onClick={() => setI(i + 1)}>
                Next
              </button>
            </div>
          </>
        )}
        <div class="button-row">
          {card && (
            <button type="button" class="btn btn-primary" onClick={share}>
              {canShareFiles('image/png') ? 'Share this card' : 'Save this card'}
            </button>
          )}
          <button type="button" class="btn" onClick={() => ref.current?.close()}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Whether there's a season's worth to wrap up: from September to January, with enough grown. */
export function seasonReady(garden: Garden, plantOf: (id: string) => Plant, today: string): boolean {
  const month = Number(today.slice(5, 7));
  if (!(month >= 9 || month === 1)) return false;
  return seasonsWorth(seasonStats(garden, seasonYear(today), undefined, (id) => plantOf(id).category === 'weed'));
}
