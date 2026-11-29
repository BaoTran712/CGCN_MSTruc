import type { WordTemplate } from '../types';
import { getTemplateKey } from './templateUtils';

export interface TemplatePair {
  variant: string;
  code: string;
  title: string;
  description: string;
  proposal: WordTemplate;
  plan: WordTemplate;
}

const TRANSFER_OPTIONS = [
  { variant: 'a', title: 'Chuyển giao trong trường', description: 'Chuyển giao tri thức từ kết quả nghiên cứu phục vụ đào tạo trong trường.' },
  { variant: 'b', title: 'Chuyển giao ngoài trường — không lợi nhuận', description: 'Chuyển giao công nghệ cho đối tác ngoài trường theo hình thức không lợi nhuận.' },
  { variant: 'c', title: 'Dịch vụ khoa học công nghệ cho đối tác ngoài trường', description: 'Thực hiện dịch vụ khoa học công nghệ theo đề xuất đặt hàng của đối tác ngoài trường.' },
  { variant: 'd', title: 'Chuyển giao xuống bệnh viện trường', description: 'Chuyển giao công nghệ để triển khai tại bệnh viện trường.' },
];

// The catalog presents one choice per transfer route; the existing form still
// receives the proposal identity and resolves both documents of that pair.
export function getTemplatePairs(templates: WordTemplate[]): TemplatePair[] {
  return TRANSFER_OPTIONS.flatMap(option => {
    const proposal = templates.find(template => getTemplateKey(template) === `1${option.variant}`);
    const plan = templates.find(template => getTemplateKey(template) === `2${option.variant}`);
    if (!proposal || !plan) return [];
    return [{ ...option, code: `1${option.variant}/2${option.variant}`, proposal, plan }];
  });
}
