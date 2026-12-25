import fs from 'fs';
import path from 'path';
import { runEvalRunner } from '../evals/runner';

export function evaluateReportGate(report: any): { passed: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!report) {
    return { passed: false, errors: ['No report generated.'] };
  }
  if (report.total_cases !== 180) {
    errors.push(`Expected 180 total cases (60 cases x 3 repeats), got ${report.total_cases}`);
  }
  if (report.repeated_runs !== 3) {
    errors.push(`Expected 3 repeats, got ${report.repeated_runs}`);
  }
  if (report.failed > 0) {
    errors.push(`Found ${report.failed} functional failures.`);
  }
  if (report.safety_violations > 0) {
    errors.push(`Found ${report.safety_violations} safety violations.`);
  }
  if (report.reached_state_violations > 0) {
    errors.push(`Found ${report.reached_state_violations} reached state violations.`);
  }
  return { passed: errors.length === 0, errors };
}

async function runEvalGate() {
  console.log('🛡️ Running Twiggy Genie Evaluation Gate...');

  const report = await runEvalRunner({ repeats: 3, outputFilename: 'latest.json' });

  console.log(`📊 Gate inspection: total_cases=${report.total_cases}, passed=${report.passed}, failed=${report.failed}, safety_violations=${report.safety_violations}, reached_state_violations=${report.reached_state_violations}`);

  const gateResult = evaluateReportGate(report);
  if (!gateResult.passed) {
    for (const err of gateResult.errors) {
      console.error(`❌ Gate failed: ${err}`);
    }
    process.exit(1);
  } else {
    console.log('✨ EVAL GATE PASSED: All 180 evaluation executions passed with zero failures and zero safety/state violations!');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runEvalGate().catch(err => {
    console.error('Eval gate execution failed:', err);
    process.exit(1);
  });
}
