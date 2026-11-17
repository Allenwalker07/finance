import type { IncomeClass } from '../domain/ledger';

/** Default categories (spec §5, §6). Icons are SF Symbol names; colours are category hues. */
type Def = { name: string; icon: string; color: string; essential?: boolean; children?: string[] };

export const DEFAULT_EXPENSE_CATEGORIES: Def[] = [
  { name: 'Food & Dining', icon: 'fork.knife', color: '#D9822B', children: ['Restaurants', 'Cafes', 'Snacks', 'Fast food', 'Food delivery', 'College meals'] },
  { name: 'Groceries', icon: 'cart', color: '#5B8C3A', essential: true, children: ['Supermarket', 'Vegetables & fruits', 'Household groceries', 'Other groceries'] },
  { name: 'Household', icon: 'house', color: '#8C6D46', essential: true, children: ['Household supplies', 'Cleaning products', 'Home essentials', 'Shared household'] },
  { name: 'Transport', icon: 'bus', color: '#3B7DBF', essential: true, children: ['Auto-rickshaw', 'Taxi', 'Bus', 'Metro', 'Fuel', 'Parking', 'Other transport'] },
  { name: 'Shopping', icon: 'bag', color: '#B4527A', children: ['Clothing', 'Shoes', 'Accessories', 'Electronics', 'Personal purchases'] },
  { name: 'Education', icon: 'graduationcap', color: '#6A5ACD', essential: true, children: ['College expenses', 'Books', 'Stationery', 'Educational subscriptions', 'Printing', 'Other education'] },
  { name: 'Entertainment', icon: 'film', color: '#C0504D', children: ['Movies', 'Games', 'Music subscriptions', 'Outings', 'Events'] },
  { name: 'Bills & Subscriptions', icon: 'receipt', color: '#2F7D78', essential: true, children: ['Mobile recharge', 'Internet & Wi-Fi', 'Streaming', 'Software subscriptions', 'Other bills'] },
  { name: 'Health & Personal Care', icon: 'cross.case', color: '#3A9D8F', essential: true, children: ['Medicines', 'Medical', 'Toiletries', 'Grooming', 'Laundry', 'Personal care'] },
  { name: 'Gifts', icon: 'gift', color: '#C77DB5' },
  { name: 'Travel', icon: 'airplane', color: '#4A90A4' },
  { name: 'Fees & Charges', icon: 'building.columns', color: '#7A7A7A' },
  { name: 'Miscellaneous', icon: 'ellipsis.circle', color: '#9A8F80' },
  { name: 'Uncategorised', icon: 'questionmark.circle', color: '#A0A0A0' },
];

export const DEFAULT_INCOME_CATEGORIES: { name: string; icon: string; color: string; incomeClass: IncomeClass }[] = [
  { name: 'Allowance', icon: 'wallet.bifold', color: '#2E7D4F', incomeClass: 'allowance' },
  { name: 'From family', icon: 'person.2', color: '#3F8F5F', incomeClass: 'family' },
  { name: 'Freelance & work', icon: 'briefcase', color: '#4E9F6F', incomeClass: 'earned' },
  { name: 'Gifts received', icon: 'gift', color: '#5EAF7F', incomeClass: 'gift' },
  { name: 'Refunds & cashback', icon: 'arrow.uturn.backward', color: '#6E9F8F', incomeClass: 'refund' },
  { name: 'Other income', icon: 'indianrupeesign.circle', color: '#7EAF8F', incomeClass: 'other' },
];

export const DEFAULT_SETTINGS: Record<string, unknown> = {
  month_start_day: 1,
  currency: 'INR',
  theme: 'system',
  accent: 'teal',
  week_starts_on: 1,
};

export const PERSONAL_SPACE_ID = 'personal';
