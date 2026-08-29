import * as p from "@clack/prompts";
import { CANCELLED, type Prompter, type Spinner } from "./types.js";

/** Interactive prompter over @clack/prompts; the token prompt is always masked. */
export class ClackPrompter implements Prompter {
  intro(title: string): void {
    p.intro(title);
  }

  note(body: string, title?: string): void {
    p.note(body, title);
  }

  async password(message: string, validate: (value: string) => string | undefined) {
    const value = await p.password({
      message,
      mask: "•",
      validate: (input) => validate(input ?? ""),
    });
    return p.isCancel(value) ? CANCELLED : value;
  }

  async confirm(message: string, initialValue: boolean) {
    const value = await p.confirm({ message, initialValue });
    return p.isCancel(value) ? CANCELLED : value;
  }

  spinner(): Spinner {
    const spinner = p.spinner();
    return {
      start: (message) => spinner.start(message),
      stop: (message) => spinner.stop(message),
    };
  }

  outro(message: string): void {
    p.outro(message);
  }

  cancel(message: string): void {
    p.cancel(message);
  }

  info(message: string): void {
    p.log.info(message);
  }

  step(message: string): void {
    p.log.step(message);
  }

  warn(message: string): void {
    p.log.warn(message);
  }

  error(message: string): void {
    p.log.error(message);
  }
}
