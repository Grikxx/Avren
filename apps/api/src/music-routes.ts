// Shared by the player and the account-only deployment. The standalone
// loopback installation can still expose its own local music resolver.
export const musicEndpoint = /^\/?(?:artist|playlist|related|discover|search|recommend|brain|lyrics|views|segments|deezer|saavn|meta|match|audio|quality)(?=[/?]|$)/i;
