// The details panel beside the plan (a sheet on phones). What it shows
// depends on what's selected and on the part of the plan you're in.

import { isSetGround } from '../model/features';
import { isContainer } from '../planting/place';
import { BedPanel } from './inspector/BedPanel';
import { FeaturePanel } from './inspector/FeaturePanel';
import { BoundaryPanel, Calibrate, GardenPanel, PlantingOverview, SunOverview } from './inspector/GardenPanel';
import { PlantingPanel, WeedPanel } from './inspector/PlantingPanel';
import type { InspectorProps } from './inspector/shared';

export { Section, type InspectorProps } from './inspector/shared';

export function Inspector(props: InspectorProps) {
  const { store, garden, selected, setSelected, setTool, calibration, clearCalibration } = props;
  if (calibration) return <Calibrate store={store} garden={garden} points={calibration} done={clearCalibration} />;

  if (selected?.type === 'planting') {
    const pl = garden.plantings.find((x) => x.id === selected.id);
    if (pl) return props.plantOf(pl.plantId).category === 'weed' ? <WeedPanel {...props} pl={pl} /> : <PlantingPanel {...props} pl={pl} />;
  }
  const f = selected?.type === 'feature' ? garden.features.find((x) => x.id === selected.id) : undefined;
  if (f) {
    if (isContainer(f)) return <BedPanel {...props} bed={f} />;
    return <FeaturePanel {...props} f={f} variant={props.sunLens ? 'sun' : 'layout'} fixed={!props.list && isSetGround(f, selected)} />;
  }

  if (selected?.type === 'boundary') {
    return <BoundaryPanel garden={garden} setTool={setTool} />;
  }

  // Nothing picked: the whole garden. Its sun first when a sun lens is on.
  return (
    <>
      {props.sunLens && <SunOverview {...props} />}
      <PlantingOverview {...props} />
      <GardenPanel store={store} garden={garden} setSelected={setSelected} setTool={setTool} embedded />
    </>
  );
}
