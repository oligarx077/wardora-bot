import { task } from '../lib/core/runtime.js';
import { runPublication } from '../lib/publishing/posts.js';

export default task('publishPost', ({ postId, slot }) => runPublication(postId, slot));
