import { z } from 'zod';
import type { LessonPart } from '../lesson';
import { form, type Form } from '../packs/form';
import { BLUE, RED, highlights, holds, labels, shows, smooth, type Assembly, type Pose, type Xy, type Xyz } from './common';

// A textbook cross-section, so the viewer's left is the patient's right.

const WALL: Xy[] = [[-3, 2.2], [-2.6, 3], [-1.6, 3.4], [-0.4, 3.2], [0.4, 3.3], [1.7, 3.5], [2.8, 3], [3.3, 2], [3.4, 0.8], [3.2, -0.6], [2.6, -2], [1.8, -3.2], [0.8, -4.3], [0.2, -4.8], [-0.6, -4.2], [-1.8, -3], [-2.8, -1.6], [-3.3, -0.2], [-3.4, 1.1]];

const RIGHT_ATRIUM: Xy[] = [[-2, 0.75], [-2.7, 1.4], [-2.4, 2.4], [-1.6, 2.8], [-0.9, 2.3], [-0.75, 1.3], [-1.1, 0.75]];
const RIGHT_VENTRICLE: Xy[] = [[-1.1, 0.75], [-0.5, 0.2], [-0.35, -1.2], [-0.8, -2.4], [-1.4, -2.75], [-2.1, -1.9], [-2.6, -0.6], [-2.2, 0.35], [-2, 0.75]];
const LEFT_ATRIUM: Xy[] = [[1.2, 0.75], [0.8, 1.4], [0.85, 2.4], [1.7, 2.8], [2.5, 2.4], [2.7, 1.4], [2.1, 0.75]];
const LEFT_VENTRICLE: Xy[] = [[2.1, 0.75], [2.5, 0.2], [2.4, -1.3], [1.9, -2.6], [1.35, -3.2], [0.75, -2.7], [0.4, -1.2], [0.6, 0.2], [1.2, 0.75]];

// One hole per side, joined at the neck where the valve sits, as the two chambers really are.
const RIGHT_SIDE = [...RIGHT_ATRIUM, ...RIGHT_VENTRICLE.slice(1, -1)];
const LEFT_SIDE = [...LEFT_ATRIUM, ...LEFT_VENTRICLE.slice(1, -1)];

const VEIN_FROM_BODY: Xyz[] = [[6.5, -1.5, 0], [5.4, -4.4, 0.2], [0, -6, 0.3], [-4.6, -3.4, 0.2], [-3.8, 0.6, 0.1], [-2.75, 1.2, 0]];
const ARTERY_TO_LUNGS: Xyz[] = [[-0.6, 0, 0.45], [-0.4, 3.2, 0.55], [-2.5, 4.4, 0.4], [-5.4, 3, 0.2], [-6.3, 1.5, 0]];
const VEIN_FROM_LUNGS: Xyz[] = [[-6.6, 3.2, -0.5], [-3, 5.4, -0.5], [1.7, 5, -0.4], [1.7, 2.9, 0]];
const AORTA: Xyz[] = [[0.6, 0, 0.45], [0.4, 3.3, 0.55], [2.8, 4.6, 0.4], [5.6, 3.2, 0.2], [6.4, 1.2, 0]];

const FLOW = { count: 42, size: 0.11, speed: 0.3, spread: 0.1, material: 'glow' } as const;

const FLAP_ANGLE = { closed: 0, open: 68 };
const flapOutline: [number, number][] = [[0, -0.05], [0.5, -0.05], [0.5, 0.05], [0, 0.05]];

function flaps(first: string, second: string, left: number, right: number, state: keyof typeof FLAP_ANGLE) {
  const angle = FLAP_ANGLE[state];
  const pose = (x: number, rz: number): Pose => [x, 0.75, 0, 0, 0, rz];
  return [holds(first, pose(left, -angle)), holds(second, pose(right, 180 + angle))];
}

const valve = (id: string, x: number, rz: number, color: string): LessonPart => ({ id, shape: 'extrude', color, position: [x, 0.75, 0], rotation: [0, 0, rz], outline: flapOutline, depth: 0.5, material: 'plastic' });

const CHAMBERS = ['wall', 'right_atrium', 'right_ventricle', 'left_atrium', 'left_ventricle'];
const beat = (amount: number, speed: number) => CHAMBERS.map(part => ({ op: 'pulse' as const, part, amount, speed }));
const resting = beat(0.04, 1.1);

function heart(): Assembly {
  const chamber = (id: string, points: Xy[], color: string): LessonPart => ({ id, shape: 'extrude', color, position: [0, 0, -0.45], outline: smooth(points), depth: 0.1, material: 'matte' });
  const tricuspid = (state: keyof typeof FLAP_ANGLE) => flaps('tricuspid', 'tricuspid_b', -2, -1.1, state);
  const mitral = (state: keyof typeof FLAP_ANGLE) => flaps('mitral', 'mitral_b', 1.2, 2.1, state);
  const parts: LessonPart[] = [
    chamber('right_atrium', RIGHT_ATRIUM, '#2F5FB8'),
    chamber('right_ventricle', RIGHT_VENTRICLE, '#2F5FB8'),
    chamber('left_atrium', LEFT_ATRIUM, '#C23A32'),
    chamber('left_ventricle', LEFT_VENTRICLE, '#C23A32'),
    { id: 'wall', shape: 'extrude', color: '#B9525A', position: [0, 0, 0], outline: smooth(WALL), holes: [smooth(RIGHT_SIDE), smooth(LEFT_SIDE)], depth: 0.8, material: 'matte' },
    valve('tricuspid', -2, 0, '#F2E3B0'),
    valve('tricuspid_b', -1.1, 180, '#F2E3B0'),
    valve('mitral', 1.2, 0, '#F2E3B0'),
    valve('mitral_b', 2.1, 180, '#F2E3B0'),
    { id: 'vena_cava', shape: 'tube', color: BLUE, position: [0, 0, 0], path: VEIN_FROM_BODY, radius: 0.34, material: 'glass' },
    { id: 'pulmonary_artery', shape: 'tube', color: BLUE, position: [0, 0, 0], path: ARTERY_TO_LUNGS, radius: 0.34, material: 'glass' },
    { id: 'pulmonary_vein', shape: 'tube', color: RED, position: [0, 0, 0], path: VEIN_FROM_LUNGS, radius: 0.32, material: 'glass' },
    { id: 'aorta', shape: 'tube', color: RED, position: [0, 0, 0], path: AORTA, radius: 0.38, material: 'glass' },
    { id: 'lungs', shape: 'blob', color: '#E79AA6', position: [0, 0, 0], balls: [[-7.5, 2.1, 0, 1.15], [-7.7, 0.4, 0, 1.25], [-6.9, 1.2, 0, 0.95]], material: 'matte' },
    { id: 'body', shape: 'blob', color: '#8D97A5', position: [0, 0, 0], balls: [[7.6, 1.8, 0, 0.95], [7.7, 0.1, 0, 1.25], [7.5, -1.6, 0, 1]], material: 'matte' },
    { id: 'flow_in', shape: 'stream', color: '#6FA8FF', position: [0, 0, 0], path: [...VEIN_FROM_BODY, [-1.55, 1.8, 0], [-1.55, 0.75, 0], [-1.4, -0.9, 0], [-1, -1.9, 0]], ...FLOW },
    { id: 'flow_lungs', shape: 'stream', color: '#6FA8FF', position: [0, 0, 0], path: [[-1.3, -1.6, 0], [-0.8, -0.6, 0.2], ...ARTERY_TO_LUNGS], ...FLOW },
    { id: 'flow_back', shape: 'stream', color: '#FF7A70', position: [0, 0, 0], path: [...VEIN_FROM_LUNGS, [1.65, 1.8, 0], [1.65, 0.75, 0], [1.5, -0.9, 0], [1.3, -2, 0]], ...FLOW },
    { id: 'flow_body', shape: 'stream', color: '#FF7A70', position: [0, 0, 0], path: [[1.3, -1.9, 0], [0.9, -0.7, 0.2], ...AORTA], ...FLOW },
  ];
  return {
    parts,
    hidden: ['flow_in', 'flow_lungs', 'flow_back', 'flow_body'],
    idle: 'beat',
    stages: {
      right_side: {
        words: ['right atrium', 'right ventricle', 'right side', 'vena cava', 'venae cavae', 'tricuspid', 'oxygen-poor', 'deoxygenated'],
        steps: [...resting, ...tricuspid('open'), ...mitral('closed'), shows('flow_in'), highlights('right_atrium'), highlights('right_ventricle'), labels('right_atrium', 'Right atrium'), labels('right_ventricle', 'Right ventricle'), labels('vena_cava', 'Oxygen-poor blood returns')],
      },
      lungs: {
        words: ['lungs', 'lung', 'pulmonary artery', 'picks up oxygen'],
        steps: [...resting, ...tricuspid('closed'), shows('flow_lungs'), highlights('lungs'), labels('lungs', 'Lungs add oxygen'), labels('pulmonary_artery', 'Pulmonary artery')],
      },
      left_side: {
        words: ['left atrium', 'left ventricle', 'left side', 'mitral', 'pulmonary veins', 'oxygen-rich'],
        steps: [...resting, ...mitral('open'), shows('flow_back'), highlights('left_atrium'), highlights('left_ventricle'), labels('left_atrium', 'Left atrium'), labels('left_ventricle', 'Left ventricle'), labels('pulmonary_vein', 'Oxygen-rich blood returns')],
      },
      body: {
        words: ['body', 'aorta', 'arteries'],
        steps: [...resting, ...mitral('closed'), shows('flow_body'), highlights('aorta'), highlights('body'), labels('aorta', 'Aorta'), labels('body', 'To the body')],
      },
      squeeze: {
        words: ['squeeze', 'squeezes', 'contract', 'contracts', 'contraction', 'systole', 'heartbeat'],
        steps: [...beat(0.1, 1.4), ...tricuspid('closed'), ...mitral('closed'), shows('flow_lungs'), shows('flow_body'), highlights('right_ventricle'), highlights('left_ventricle'), labels('left_ventricle', 'Ventricles squeeze together')],
      },
      beat: { words: [], steps: resting },
    },
  };
}

export const HEART: Form<Assembly> = form(
  'heart',
  'no fields; a cross-section with the lungs and body. Stages: right_side, lungs, left_side, body, squeeze.',
  z.strictObject({}),
  {},
  heart,
);
