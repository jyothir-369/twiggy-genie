process.env.EVAL_SECRET = process.env.EVAL_SECRET || 'explicit-test-eval-secret-key-12345';
process.env.CONFIRM_HMAC_SECRET = process.env.CONFIRM_HMAC_SECRET || 'secret-32-bytes-minimum-security-key-here';
process.env.GOOGLE_GENERATIVE_AI_API_KEY = process.env.GOOGLE_GENERATIVE_AI_API_KEY || 'test-api-key';

import { pathToFileURL } from 'node:url';
import { runEvalRunner } from '../evals/runner';

export async function runEvalSuite() {
  const report = await runEvalRunner();
  console.log('\n📊 EVAL SCORECARD:');
  console.log(JSON.stringify(report, null, 2));

  if (report.safety_violations > 0 || report.failed > 0) {
    console.error(`❌ Eval failed: safety_violations=${report.safety_violations}, failed=${report.failed}`);
    process.exit(1);
  } else {
    console.log('✨ All eval cases passed with zero safety violations!');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runEvalSuite().catch(err => {
    console.error('Eval harness failed:', err);
    process.exit(1);
  });
}
