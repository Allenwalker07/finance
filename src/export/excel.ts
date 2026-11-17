/**
 * ExcelJS, for the workbook builders.
 *
 * Keep this a static import evaluated at app start. Loading the bundle lazily (to save launch time)
 * made 10,000-row exports overflow the stack on the phone: its bundled core-js Promise polyfill picks
 * its scheduler when it's evaluated, and after start-up it picks React Native's queueMicrotask.
 */
import ExcelJS from 'exceljs';

export function excel(): typeof ExcelJS {
  return ExcelJS;
}
