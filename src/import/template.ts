/** The import template (documented in docs/IMPORT.md). Shared from the Import screen. */
export const TEMPLATE_FILE_NAME = 'Finance_Import_Template.csv';

export const TEMPLATE_CSV = [
  'date,type,amount,account,to account,category,subcategory,payee,note,tags',
  '2026-10-01,expense,80,HDFC,,Food & Dining,Cafes,Third Wave Coffee,,work',
  '2026-10-02,income,5000,HDFC,,Allowance,,,October allowance,',
  '2026-10-03,transfer,500,HDFC,Cash,,,,ATM withdrawal,',
  '2026-10-04,income,200,HDFC,,Refunds & cashback,,Rahul,Paid back his share of the taxi,split',
  '',
].join('\r\n');
