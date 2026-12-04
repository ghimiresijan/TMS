import { tmpdir } from 'os';
import { join } from 'path';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123456';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://tailor:tailor_dev_pw@localhost:5432/tailor_erp_test';
process.env.SETUP_TOKEN = 'setup-token-for-tests';
process.env.UPLOAD_DIR = join(tmpdir(), 'tailor-erp-test-uploads');
