/** Wording for recurring payments. */
import type { Rule } from '../../services/recurringService';

export const ruleName = (r: Rule) => r.template.payee || r.template.description || 'Recurring payment';
