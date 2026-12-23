import type { Report } from './report.ts';

/** Human-readable summary for the terminal; the JSON report stays the machine contract. */
export function formatReport(report: Report): string {
  const { summary, target, throttling } = report;
  const lines: string[] = [];

  lines.push(`${target.kind === 'url' ? 'URL        ' : 'Scenario   '} ${target.title}`);
  lines.push(`Interaction ${target.interaction}`);
  lines.push(`Throttling  ${throttling.name} (CPU ${throttling.cpuRate}x, ${networkLabel(report)})`);
  lines.push(`Chromium    ${report.environment['chromiumVersion']} (sandbox on)`);
  lines.push('');

  if (summary.latencyMs) {
    lines.push(
      `Lab interaction latency over ${summary.repeats} runs: ` +
        `median ${summary.latencyMs.median} ms ` +
        `(min ${summary.latencyMs.min}, p75 ${summary.latencyMs.p75}, max ${summary.latencyMs.max})`,
    );
  } else {
    lines.push(
      `Lab interaction latency: every run stayed under the ` +
        `${report.environment['observableThresholdMs']} ms observable threshold.`,
    );
  }
  if (summary.runsBelowThreshold > 0 && summary.latencyMs) {
    lines.push(`  ${summary.runsBelowThreshold} of ${summary.repeats} runs were below the threshold.`);
  }

  const phases = report.runs.find((run) => run.phases !== null)?.phases;
  if (phases) {
    lines.push(
      `  Phases (first measured run): input delay ${phases.inputDelayMs} ms, ` +
        `processing ${phases.processingMs} ms, presentation ${phases.presentationMs} ms`,
    );
  }

  lines.push('');
  lines.push('Scripts blamed for the interaction:');
  if (summary.topScripts.length === 0) {
    lines.push('  none — no long animation frame overlapped the interaction.');
  } else {
    for (const script of summary.topScripts.slice(0, 5)) {
      const where = script.sourceURL ? shorten(script.sourceURL) : '(unknown source)';
      const name = script.functionName || '(anonymous)';
      const forced =
        script.forcedStyleAndLayoutMs > 0
          ? `, ${script.forcedStyleAndLayoutMs} ms forced layout`
          : '';
      lines.push(`  ${script.durationMs} ms  ${name}  ${where}  [${script.invoker}]${forced}`);
    }
  }

  lines.push('');
  lines.push(`Layout shift (CLS, as the metric counts it): median ${summary.clsOfficial.median}`);
  lines.push(
    `Shift caused by the interaction (excluded from CLS): median ${summary.shiftAfterInteraction.median}`,
  );

  return lines.join('\n');
}

function networkLabel(report: Report): string {
  const { network } = report.throttling;
  if (!network) return 'no network shaping';
  return `${network.downloadKbps} kbps down, ${network.latencyMs} ms RTT`;
}

function shorten(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}
