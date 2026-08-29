import { CANCELLED, type Cancelled, type Prompter, type Spinner } from "../../src/cli/types.js";

export type ScriptedAnswer = string | boolean | Cancelled;

/** Answers prompts from a queue and records everything that would have been shown. */
export class ScriptedPrompter implements Prompter {
  readonly output: string[] = [];
  readonly prompts: string[] = [];
  private readonly answers: ScriptedAnswer[];

  constructor(answers: ScriptedAnswer[] = []) {
    this.answers = [...answers];
  }

  get transcript(): string {
    return this.output.join("\n");
  }

  private next(kind: "password" | "confirm", message: string): ScriptedAnswer {
    this.prompts.push(`${kind}:${message}`);
    if (!this.answers.length) throw new Error(`No scripted answer for ${kind} prompt: ${message}`);
    return this.answers.shift() as ScriptedAnswer;
  }

  intro(title: string): void {
    this.output.push(`intro:${title}`);
  }

  note(body: string, title?: string): void {
    this.output.push(`note:${title ?? ""}:${body}`);
  }

  async password(message: string, validate: (value: string) => string | undefined) {
    const answer = this.next("password", message);
    if (answer === CANCELLED) return CANCELLED;
    if (typeof answer !== "string") throw new Error("password prompt expects a string answer");
    const problem = validate(answer);
    if (problem) throw new Error(`scripted token rejected by validation: ${problem}`);
    return answer;
  }

  async confirm(message: string) {
    const answer = this.next("confirm", message);
    if (answer === CANCELLED) return CANCELLED;
    if (typeof answer !== "boolean") throw new Error("confirm prompt expects a boolean answer");
    return answer;
  }

  spinner(): Spinner {
    return {
      start: (message) => this.output.push(`spinner:${message}`),
      stop: (message) => this.output.push(`spinner-stop:${message}`),
    };
  }

  outro(message: string): void {
    this.output.push(`outro:${message}`);
  }

  cancel(message: string): void {
    this.output.push(`cancel:${message}`);
  }

  info(message: string): void {
    this.output.push(`info:${message}`);
  }

  step(message: string): void {
    this.output.push(`step:${message}`);
  }

  warn(message: string): void {
    this.output.push(`warn:${message}`);
  }

  error(message: string): void {
    this.output.push(`error:${message}`);
  }
}
