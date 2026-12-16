import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import * as ContentPreferencesController from './content-preferences.controller';

const router = Router();

router.get('/content-preferences', authenticate, ContentPreferencesController.getContentPreferences);
router.patch('/content-preferences', authenticate, ContentPreferencesController.updateContentPreferences);
router.post('/content-preferences/filter-keywords', authenticate, ContentPreferencesController.addFilterKeyword);
router.delete('/content-preferences/filter-keywords', authenticate, ContentPreferencesController.removeFilterKeyword);

export default router;
