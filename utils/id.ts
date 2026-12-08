// Generate ID key for boards entries.
// Upgraded from Math.random (@ af6ee01) to crypto.getRandomValues;
// alphabet/length contract unchanged (callers use makeid(8)).
const makeid = (length: number) => {
    const characters =
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    let result = '';
    for (let i = 0; i < length; i++) {
        result += characters.charAt(bytes[i] % characters.length);
    }
    return result;
};


export default makeid;
