/**
 * Build an export, read it back, and only then hand it over. The model is computed once; the file is
 * written from it and validated against it, so "Discrepancy found" means the file is wrong, not the app.
 */
import type { Db } from '../db/types';
import type { ISODate } from '../domain/period';
import { exportFileName, getDataModel, getReportModel, type DataModel, type DataRange, type ReportModel } from '../services/exportQueries';
import { buildDataWorkbook } from './dataWorkbook';
import { buildReportWorkbook } from './reportWorkbook';
import { validateData, validateReport, type Discrepancy } from './validate';

export type ExportResult =
  | { ok: true; bytes: Uint8Array; fileName: string; rows: number; ms: number }
  | { ok: false; problems: Discrepancy[]; fileName: string };

export async function exportReport(db: Db, key: string, today: ISODate, now: string, appVersion: string): Promise<ExportResult & { model: ReportModel }> {
  const t0 = Date.now();
  const model = getReportModel(db, key, today, now, appVersion);
  const bytes = await buildReportWorkbook(model);
  const problems = await validateReport(bytes, model);
  const fileName = exportFileName('report', { kind: 'month', key }, today);
  return problems.length ? { ok: false, problems, fileName, model } : { ok: true, bytes, fileName, rows: model.rows.length, ms: Date.now() - t0, model };
}

export async function exportData(db: Db, range: DataRange, filter: DataModel['filter'], today: ISODate, now: string, appVersion: string): Promise<ExportResult & { model: DataModel }> {
  const t0 = Date.now();
  const model = getDataModel(db, range, filter, now, appVersion);
  const bytes = await buildDataWorkbook(model);
  const problems = await validateData(bytes, model);
  const fileName = exportFileName('data', range, today);
  return problems.length ? { ok: false, problems, fileName, model } : { ok: true, bytes, fileName, rows: model.rows.length, ms: Date.now() - t0, model };
}
