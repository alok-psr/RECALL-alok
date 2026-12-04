export function readIndexProgress(report) {
  if (!Number.isInteger(report?.total) || report.total < 0) return null;
  const { total } = report;
  const processed = Number.isInteger(report.processed) ? Math.min(total, Math.max(0, report.processed)) : 0;
  return { total, processed, percent: total === 0 ? null : Math.floor(processed / total * 100) };
}
