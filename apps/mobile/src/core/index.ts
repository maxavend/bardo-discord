// API pública del núcleo. Los módulos importan desde '@/core'.
export { channelFetch, channelJson, channelStore, getSession, onSessionReplaced } from './instance';
export { appApi, gateFetch, guildIconUrl, userAvatarUrl, webChannelUrl } from './app-api';
export type { AppConnection, ConnectionsPayload, AppGuild, ChannelsPayload, ChannelContentPayload, ChannelSessionPayload, VersionPayload } from './app-api';
export { useChannelState, readRecentChannels, rememberChannel, forgetChannel, hasSeenWelcome, markWelcomeSeen } from './channel';
export type { ChannelSession, ChannelContext, ChannelState } from './channel';
export type { ChannelFetchInit } from './channel-fetch';
export { ApiError, OfflineError } from './errors';
export { bardoEvents } from './events';
export type { BardoEvents } from './events';
export { ORIGIN, APP_VERSION, CLIENT_ID, INSTALL_URL, isDemoMode, setDemoMode, DEMO_FROM_ENV, isSafeExternalUrl } from './config';
export { AUTH_ERRORS, authErrorMessage, SignInError } from './oauth';
export type { BardoUser } from './session';
export { needsUpdate, compareVersions } from './version';
