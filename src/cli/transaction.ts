export interface RollbackReport {
  restored: string[];
  failed: Array<{ label: string; error: string }>;
}

/** Undo stack for multi-step changes; rollback runs in reverse and keeps going past failures. */
export class Transaction {
  private readonly steps: Array<{ label: string; undo: () => Promise<void> }> = [];

  record(label: string, undo: () => Promise<void>): void {
    this.steps.push({ label, undo });
  }

  get labels(): string[] {
    return this.steps.map((step) => step.label);
  }

  async rollback(): Promise<RollbackReport> {
    const report: RollbackReport = { restored: [], failed: [] };
    while (this.steps.length) {
      const step = this.steps.pop();
      if (!step) break;
      try {
        await step.undo();
        report.restored.push(step.label);
      } catch (error) {
        report.failed.push({ label: step.label, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return report;
  }
}
