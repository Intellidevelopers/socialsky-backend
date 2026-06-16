
import { extractHashtags } from './src/shared/utils/social-text.util';

const testText = 'Hello #test #anothertag #TEST #HelloWorld123!';
const tags = extractHashtags(testText);

console.log('Extracted tags:', tags);
