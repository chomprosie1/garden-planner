import { useMemo, useRef, useState } from 'preact/hooks';
import { firstJob, toggleWishlist } from '../calendar/jobs';
import { latestNews } from '../content/whatsNew';
import { seasonFor } from '../content/seasons';
import { todayIso } from '../model/ids';
import { makeSpace } from '../model/spaces';
import { updateGarden, type Store } from '../model/store';
import type { Balcony, Garden } from '../model/types';
import { balconyLight, setBalcony } from '../planting/balcony';
import { markBedsToMake } from '../planting/firstBed';
import { applyKit, kitsFor, type Kit } from '../planting/kits';
import { spacingStyle } from '../planting/place';
import type { Prefs, PrefsStore, View } from '../theme/prefs';
import { leftOutText, parseFileText } from '../storage/file';
import { GardenNameField, placeText, restoreBackup, UseLocationButton } from './GardenSettings';
import { BalconyFields } from './BalconyFields';
import { KitPicker } from './KitPicker';
import { EasyToRead } from './LookPicker';
import { PlaceSearch } from './PlaceSearch';
import { PlantIcon } from './PlantIcon';
import { SeasonPhoto } from './SeasonPhoto';
import { SpacePicker, type SpaceChoice } from './SpacePicker';
import { usePlants } from './usePlants';
import { featureLabel } from '../model/features';
import { nameListBeds } from '../model/listLayout';
import { isListed } from '../planting/listPlant';
import { Icon } from './icons';

interface Props {
  store: Store;
  garden: Garden;
  prefs: Prefs;
  prefsStore: PrefsStore;
  go: (v: View) => void;
  /** A message once the app is showing, such as what a restore left out. */
  notify?: (text: string) => void;
  /** Setting up another garden, or starting again: straight to the questions, with no welcome. */
  again?: boolean;
  /** At the end, with a job to do: Today, with the first job picked out. */
  showFirst?: () => void;
}

type Step = 'where' | 'track' | 'space' | 'grow';

/** Popular, easy plants to pick from on the first run: things people most often want to grow first. */
export const FAVOURITES = ['tomato', 'lettuce', 'strawberry', 'basil', 'potato', 'courgette', 'carrot', 'radish', 'french-bean', 'pea', 'chilli', 'mint', 'sweet-pea', 'sunflower', 'cosmos', 'lavender'];

/** Spaces with beds of their own, which may not be there yet. */
const BEDS_TO_MAKE = ['garden', 'allotment', 'bed'];

/**
 * First run: where your garden is, what you're growing in, and what you'd like to grow (a starter kit, and
 * favourites for your sowing list). Then Today, with real jobs. Every step can be skipped; the look is in Settings.
 */
export function Onboarding({ store, garden, prefs, prefsStore, go, notify, again = false, showFirst }: Props) {
  const [step, setStep] = useState(again ? 1 : 0);
  const backupInput = useRef<HTMLInputElement>(null);
  const [restoring, setRestoring] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; lines: string[] } | null>(null);
  const [choice, setChoice] = useState<SpaceChoice | null>(null);
  /** Beds on the plan that aren't in the ground yet: they get a job to make them. */
  const [notYet, setNotYet] = useState(false);
  /** What you've said about a balcony. */
  const [balcony, setBalconyAnswers] = useState<Balcony>({});
  /** The kit you chose, or none; undefined until you choose, when it's the first offered (the one that can go in soonest). */
  const [kitChosen, setKit] = useState<Kit | null | undefined>(undefined);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  /** The kit at full size, not a first garden's. */
  const [bigger, setBigger] = useState(false);
  /** Kept as a list of beds (the simplest, offered first) or a plan. */
  const [asList, setAsList] = useState(true);
  /** The garden as it was before a space was made, so going back and choosing again replaces it. */
  const [before] = useState(garden);
  const { plants, plantOf } = usePlants([], spacingStyle(garden));
  const byId = useMemo(() => new Map((plants ?? []).map((p) => [p.id, p])), [plants]);
  const month = new Date().getMonth() + 1;
  // "What are you growing in?" is only asked of an empty garden (not one restored from a backup).
  const empty = before.boundary.length === 0 && before.features.length === 0;
  const steps: Step[] = empty ? ['where', 'track', 'space', 'grow'] : ['where', 'grow'];
  const current = steps[step - 1];
  const kits = choice && plants ? kitsFor(choice.space, month, (id) => byId.get(id) ?? null, choice.space === 'balcony' ? balconyLight(balcony) : null) : [];
  const kit = kitChosen === undefined ? (kits[0] ?? null) : kitChosen;

  const finish = (skipped = false) => {
    if (!skipped) {
      store.apply(
        updateGarden((g) => {
          let next = g;
          // The space, laid out fresh from the garden as it was, then the kit in its beds.
          if (empty && choice) next = makeSpace({ ...next, boundary: before.boundary, features: before.features, plantings: before.plantings }, choice.space, choice.w, choice.d, choice.sideReturn ?? null, { border: choice.border !== false });
          // The kit chosen for you only if you saw it: Skip before the last step plants none.
          const planted = kitChosen !== undefined ? kitChosen : current === 'grow' ? kit : null;
          if (planted && plants) next = applyKit(next, planted, (id) => byId.get(id) ?? null, todayIso(), bigger);
          if (empty && notYet && choice && BEDS_TO_MAKE.includes(choice.space)) next = markBedsToMake(next);
          // After the kit, so its pots take the light too.
          if (empty && choice?.space === 'balcony') next = setBalcony(next, balcony);
          for (const id of picked) if (!next.wishlist.includes(id)) next = toggleWishlist(next, id);
          // A list, if that was chosen (or left as it was offered) once the question was asked.
          if (empty && asList && steps.indexOf('track') <= step - 1) next = nameListBeds({ ...next, view: 'list' }, isListed(next), featureLabel);
          return next;
        }),
      );
    }
    // Everything's new to someone just starting: no "What's new" until the next change. Someone setting up another garden has seen it.
    // Nor a welcome back on the next launch: you've just been here.
    prefsStore.set({ onboarded: true, welcomeAgain: false, seenNews: again ? prefs.seenNews : latestNews().id, welcomedOn: todayIso() });
    // Today, with the first job picked out: what to do first. Skipped, or nothing to do yet: Today with Getting started.
    const first = skipped || !plants ? null : firstJob(store.get().garden, plantOf, new Date(), { weeding: prefs.weeding, feeding: prefs.feeding });
    if (first && showFirst) showFirst();
    else go('home');
  };
  /** Something typed or found in the place search, but not chosen. */
  const [placePending, setPlacePending] = useState(false);
  const [askPlace, setAskPlace] = useState(0);
  // Next with a place typed or found but not chosen asks for it, rather than keeping the middle of England.
  const next = () => (current === 'where' && placePending ? setAskPlace((n) => n + 1) : step < steps.length ? setStep(step + 1) : finish());
  const toggle = (id: string) => {
    const s = new Set(picked);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setPicked(s);
  };

  /** A new phone or computer: straight back to the garden from a copy of it, with no setting up. */
  const fromBackup = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    let result;
    try {
      result = parseFileText(await file.text());
    } catch {
      return setMessage({ kind: 'error', lines: ['That file couldn’t be read.'] });
    }
    if (!result.ok) return setMessage({ kind: 'error', lines: ['That file couldn’t be restored:', ...result.errors.slice(0, 4)] });
    // Nothing else on this screen while it's coming back: the steps of setting up would overwrite it.
    setMessage(null);
    setRestoring(true);
    let restored: unknown;
    try {
      restored = await restoreBackup(store, prefsStore, result, false, false);
    } catch {
      restored = null;
    }
    if (restored === null) {
      setRestoring(false);
      return setMessage({ kind: 'error', lines: ['There wasn’t enough room in this browser to restore that garden. Try clearing space or removing a backup with photos.'] });
    }
    // It's been set up already, on the old device.
    prefsStore.set({ onboarded: true, welcomeAgain: false, seenNews: latestNews().id, welcomedOn: todayIso(), setupHidden: true, northChecked: true });
    go('home');
    if (result.leftOut) notify?.(`Your garden is back.${leftOutText(result.leftOut)}`);
  };

  if (step === 0)
    return (
      <div class={`welcome ${prefs.photos === 'off' ? 'welcome-plain' : ''}`}>
        {prefs.photos !== 'off' && <SeasonPhoto month={month} sizes="100vw" class="welcome-photo" />}
        <div class={`welcome-text ${prefs.photos === 'off' ? '' : 'on-photo'}`}>
          <p class="eyebrow">{seasonFor(month).name}</p>
          <h1 class="title welcome-title">Plan your garden, month by month.</h1>
          <p>Lay it out to scale, choose what to grow where, and see what to do each week.</p>
          <div class="button-row">
            <button type="button" class="btn btn-primary btn-large" disabled={restoring} onClick={() => (setMessage(null), setStep(1))}>
              Get started
            </button>
            <button type="button" class={`btn ${prefs.photos === 'off' ? '' : 'btn-on-photo'}`} disabled={restoring} onClick={() => finish(true)}>
              Skip
            </button>
            {/* Only with nothing to lose: Settings asks before replacing a garden. */}
            {empty && (
              <button type="button" class={`btn ${prefs.photos === 'off' ? '' : 'btn-on-photo'}`} disabled={restoring} onClick={() => backupInput.current?.click()}>
                I have a backup
              </button>
            )}
            <input ref={backupInput} type="file" accept="application/json,.json" hidden aria-label="Choose a backup file" onChange={fromBackup} />
          </div>
          {restoring && (
            <p role="status" aria-live="polite">
              Bringing your garden back…
            </p>
          )}
          {message && (
            <div class={`message ${message.kind}`} role="status">
              {message.lines.map((l) => (
                <p key={l}>{l}</p>
              ))}
            </div>
          )}
          <div class="welcome-read">
            <EasyToRead prefs={prefs} prefsStore={prefsStore} />
          </div>
        </div>
      </div>
    );

  return (
    <div class="onboarding">
      <div class="onboarding-inner">
        {/* One piece of text, so a screen reader doesn't read it in fragments. */}
        <p class="eyebrow">{`Step ${step} of ${steps.length}`}</p>
        {current === 'where' ? (
          <>
            <h1 class="title">Where’s your garden?</h1>
            <p class="muted">A postcode or town is enough. It times the sun and shade, the frosts and the seasons.</p>
            <PlaceSearch store={store} onPending={setPlacePending} ask={askPlace} />
            <UseLocationButton store={store} onMessage={setMessage} />
            <p class="place-now">{placeText(garden)}</p>
            {message && (
              <div class={`message ${message.kind}`} role="status">
                {message.lines.map((l) => (
                  <p key={l}>{l}</p>
                ))}
              </div>
            )}
            <GardenNameField store={store} garden={garden} />
            <div class="onboarding-read">
              <EasyToRead prefs={prefs} prefsStore={prefsStore} />
            </div>
          </>
        ) : current === 'track' ? (
          <>
            <h1 class="title">How would you like to keep track?</h1>
            <p class="muted">You can change your mind later, in Settings.</p>
            <div class="kit-picker track-picker" role="radiogroup" aria-label="How to keep track">
              <label class="kit-option">
                <input type="radio" name="track" checked={asList} onChange={() => setAsList(true)} />
                <span class="kit-card">
                  <span class="track-picture track-list" aria-hidden="true">
                    {['lettuce', 'tomato', 'carrot'].filter((id) => byId.has(id)).map((id) => (
                      <PlantIcon key={id} plant={byId.get(id)!} size={30} view="side" />
                    ))}
                  </span>
                  <span class="kit-text">
                    <span class="kit-title">Just a list of my beds <span class="badge badge-ok">Simplest</span></span>
                    <span class="kit-blurb">Your beds, pots and greenhouse, with the plants in each. No drawing: jobs, reminders and harvests all the same.</span>
                  </span>
                </span>
              </label>
              <label class="kit-option">
                <input type="radio" name="track" checked={!asList} onChange={() => setAsList(false)} />
                <span class="kit-card">
                  <span class="track-picture track-plan" aria-hidden="true">
                    <Icon name="plan" size={34} />
                  </span>
                  <span class="kit-text">
                    <span class="kit-title">A plan of my garden</span>
                    <span class="kit-blurb">Drawn to scale, with sun and shade through the year, spacing checks and 3D.</span>
                  </span>
                </span>
              </label>
            </div>
          </>
        ) : current === 'space' ? (
          <>
            <h1 class="title">What are you growing in?</h1>
            <p class="muted">{asList ? 'Pick the nearest. It comes with beds ready for plants; you can rename them, add more or take some away.' : 'Pick the nearest, then its size. It’s laid out for you, ready for plants; you can move and change everything.'}</p>
            <SpacePicker
              sized={!asList}
              value={choice}
              onChange={(c) => {
                if (c.space !== choice?.space) setKit(undefined);
                setChoice(c);
              }}
            />
            {choice?.space === 'balcony' && (
              <>
                <h2 class="onboarding-sub">About your balcony</h2>
                <BalconyFields
                  value={balcony}
                  onChange={(b) => {
                    // The kit offered depends on the light.
                    setKit(undefined);
                    setBalconyAnswers(b);
                  }}
                />
              </>
            )}
          </>
        ) : (
          <>
            <h1 class="title">What would you like to grow?</h1>
            {kits.length > 0 && (
              <>
                <h2 class="onboarding-sub">Start from a kit</h2>
                <p class="muted small">Planted for you, ready to sow when the time comes. You can change anything.</p>
                <KitPicker kits={kits} value={kit} onChange={setKit} plantOf={plantOf} bigger={bigger} setBigger={setBigger} {...(choice ? { choice } : {})} />
              </>
            )}
            {choice && BEDS_TO_MAKE.includes(choice.space) && (
              <fieldset class="beds-there">
                <legend class="onboarding-sub">Are these beds there yet?</legend>
                <label class="check">
                  <input type="radio" name="beds-there" checked={!notYet} onChange={() => setNotYet(false)} />
                  Yes, they’re there
                </label>
                <label class="check">
                  <input type="radio" name="beds-there" checked={notYet} onChange={() => setNotYet(true)} />
                  Not yet: I’ll make them, and I’d like to know how
                </label>
              </fieldset>
            )}
            <h2 class="onboarding-sub">{kits.length ? 'And anything else?' : 'Pick some favourites'}</h2>
            <p class="muted small">They go on your list to grow, with sowing jobs when it’s time.</p>
            <div class="favourites" role="group" aria-label="Plants you’d like to grow">
              {FAVOURITES.filter((id) => byId.has(id)).map((id) => (
                <button key={id} type="button" class="chip favourite" aria-pressed={picked.has(id)} onClick={() => toggle(id)}>
                  <PlantIcon plant={byId.get(id)!} size={22} view="side" />
                  {byId.get(id)!.commonName}
                </button>
              ))}
            </div>
          </>
        )}
        <div class="button-row onboarding-actions">
          {!(again && step === 1) && (
            <button type="button" class="btn" onClick={() => setStep(step - 1)}>
              Back
            </button>
          )}
          <button type="button" class="btn btn-primary" onClick={next} disabled={current === 'grow' && !plants}>
            {step < steps.length ? 'Next' : 'Start growing'}
          </button>
          <button type="button" class="btn btn-quiet" onClick={() => finish()}>
            Skip
          </button>
        </div>
      </div>
    </div>
  );
}
