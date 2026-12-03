import { registrationPageResponse } from '../server/site.js';

export default { fetch: request => registrationPageResponse(request, true) };
