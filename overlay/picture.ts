import type { LessonFigure, LessonLine, LessonPart } from '../shared/lesson';
import { Board } from './board';
import { Stage } from './stage';

/** The picture inside a quick answer, drawn by the same code as a lesson's. Loaded when first needed. */
export class Picture {
  private readonly stage = new Stage(document.getElementById('model') as HTMLCanvasElement, document.getElementById('labels')!);
  private readonly board = new Board(document.getElementById('board') as unknown as SVGSVGElement);
  private request = 0;

  begin(): void {
    this.stop();
    this.stage.begin();
    this.board.begin();
  }

  addPart(part: LessonPart): void {
    this.stage.addPart(part);
    if (!this.request) this.request = requestAnimationFrame(this.loop);
  }

  addFigure(figure: LessonFigure): void {
    this.board.addFigure(figure);
  }

  apply(steps: LessonLine['steps']): void {
    for (const step of steps) {
      this.stage.apply(step);
      this.board.apply(step);
    }
  }

  clear(): void {
    this.stop();
    this.stage.clear();
    this.stage.renderEmpty();
    this.board.clear();
  }

  private stop(): void {
    cancelAnimationFrame(this.request);
    this.request = 0;
  }

  private readonly loop = (now: number) => {
    this.request = requestAnimationFrame(this.loop);
    this.stage.frame(now);
  };
}
