// Node test reporter: no test names, exception text, SQL or browser output escapes.
export default async function* report(events) {
  const counts = { passed: 0, failed: 0, skipped: 0 };
  for await (const event of events) {
    if (event.type === 'test:pass') {
      if (event.data.skip || event.data.todo) counts.skipped++;
      else counts.passed++;
    }
    if (event.type === 'test:fail') counts.failed++;
  }
  yield JSON.stringify(counts);
}
