import { beforeEach } from 'vitest';
import { invalidateHostLabels } from '@/composables/useHostLabels';
import { useToast } from '@/composables/useToast';

beforeEach(() => {
  invalidateHostLabels();
  useToast().clear();
});
