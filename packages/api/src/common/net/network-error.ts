/** The code of a network error of Node or of its fetch, such as ECONNREFUSED. */
const NETWORK_ERROR = /^(E[A-Z]+$|EAI_|UND_ERR_)/;

export function isNetworkErrorCode(code: string | undefined): code is string {
  return code !== undefined && NETWORK_ERROR.test(code);
}
