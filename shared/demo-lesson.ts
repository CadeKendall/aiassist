import { pitchRadius, type OverlayLesson } from './lesson';

const MODULE = 0.1;
const SMALL_TEETH = 12;
const LARGE_TEETH = 24;
const DRIVER_SPEED = 1.1;

const smallRadius = pitchRadius(SMALL_TEETH, MODULE);
const largeRadius = pitchRadius(LARGE_TEETH, MODULE);
const centerX = (smallRadius + largeRadius) / 2;

/** Built-in lesson for trying the overlay before the AI is connected. */
export const demoLesson: OverlayLesson = {
  version: 1,
  title: 'How two gears trade speed for force',
  parts: [
    {
      id: 'small',
      shape: 'gear',
      teeth: SMALL_TEETH,
      module: MODULE,
      thickness: 0.3,
      bore: 0.12,
      color: '#f2a03d',
      position: [-centerX, 0, 0],
    },
    {
      id: 'large',
      shape: 'gear',
      teeth: LARGE_TEETH,
      module: MODULE,
      thickness: 0.3,
      bore: 0.18,
      color: '#3f8fd2',
      position: [centerX, 0, 0],
      // Half a tooth, so a gap on this gear faces the small gear's first tooth.
      rotation: [0, 0, 180 / LARGE_TEETH],
    },
  ],
  lines: [
    {
      say: 'Here are two gears that mesh. The small one has twelve teeth, and the large one has twenty four.',
      steps: [
        { op: 'show', part: 'small' },
        { op: 'show', part: 'large' },
        { op: 'label', part: 'small', text: '12 teeth', side: 'above' },
        { op: 'label', part: 'large', text: '24 teeth', side: 'above' },
      ],
    },
    {
      say: 'Turn the small gear, and each of its teeth pushes one tooth on the large gear.',
      steps: [
        { op: 'highlight', part: 'small' },
        { op: 'label', part: 'small', text: 'Input', side: 'above' },
        { op: 'spin', part: 'small', speed: DRIVER_SPEED },
        { op: 'spin', part: 'large', speed: (-DRIVER_SPEED * smallRadius) / largeRadius },
      ],
    },
    {
      say: 'The large gear has twice the teeth, so it turns at half the speed, in the opposite direction.',
      steps: [
        { op: 'unhighlight', part: 'small' },
        { op: 'highlight', part: 'large' },
        { op: 'label', part: 'large', text: 'Half the speed', side: 'above' },
      ],
    },
    {
      say: 'Ignoring friction, it also delivers twice the torque. That is the trade: speed for force.',
      steps: [{ op: 'label', part: 'large', text: 'Twice the torque', side: 'above' }],
    },
  ],
};
