import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import * as ContentPreferencesController from './content-preferences.controller';

const router = Router();

router.use(authenticate);

router.get('/content-preferences', ContentPreferencesController.getContentPreferences);
router.patch('/content-preferences', ContentPreferencesController.updateContentPreferences);
router.post('/content-preferences/filter-keywords', ContentPreferencesController.addFilterKeyword);
router.delete('/content-preferences/filter-keywords', ContentPreferencesController.removeFilterKeyword);

export default router;
