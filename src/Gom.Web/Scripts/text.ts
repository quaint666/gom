import type { Failure } from './api.js';
import { limits } from './limits.js';
import { say } from './say.js';
import { longestVideo } from './videoPlan.js';

/** A number as the page's language writes it: 4.000 and 1,2 in Vietnamese. */
const numberFormat = new Intl.NumberFormat(say.locale, { maximumFractionDigits: 1 });
const number = (n: number): string => numberFormat.format(n);
/** Made once: making one is slow, and pins and quotes are cut at every drawing. */
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The sentence for a failure, from the table. The sign-in sentence never says whether the ID exists. */
export function errorText(failure: Failure): string {
  const l = limits();
  switch (failure.error) {
    case 'terms_required': return say.errors.termsRequired;
    case 'invalid_report': return say.errors.invalidReport;
    case 'report_limit': return say.errors.reportLimit;
    case 'invalid_credentials': return say.errors.invalidCredentials;
    case 'too_many_attempts':
      if (failure.retryAfter === undefined) return say.errors.tooManyAttempts;
      return failure.retryAfter < 60 ? say.errors.tooManyAttemptsWait(failure.retryAfter) : say.errors.tooManyAttemptsMinutes(Math.ceil(failure.retryAfter / 60));
    case 'sign_in_closed': return say.errors.signInClosed;
    case 'id_taken': return say.errors.idTaken;
    case 'invalid_gom_id': return say.errors.invalidGomId(l.gomIdMin, l.gomIdMax);
    case 'password_too_short': return say.errors.passwordTooShort(l.passwordMin);
    case 'password_too_long': return say.errors.passwordTooLong(l.passwordMax);
    case 'password_too_common': return say.errors.passwordTooCommon;
    case 'password_has_name': return say.errors.passwordHasName;
    case 'password_short_for_two_step_off': return say.errors.passwordShortForTwoStepOff(l.passwordMin);
    case 'password_too_short_two_step': return say.errors.passwordTooShort(l.passwordMinTwoStep);
    case 'invalid_display_name': return say.errors.invalidDisplayName(l.nameChars);
    case 'wrong_password': return say.errors.wrongPassword;
    case 'code_required': return say.errors.codeRequired;
    case 'invalid_code': return say.errors.invalidCode;
    case 'two_step_on': return say.errors.twoStepOn;
    case 'two_step_off': return say.errors.twoStepOff;
    case 'two_step_required': return say.errors.twoStepRequired;
    case 'recovery_key': return say.keys.notPassword;
    case 'chat_blocked': return say.errors.chatBlocked;
    case 'location_stays': return say.errors.locationStays;
    case 'invalid_key_data': return say.errors.invalidKeyData;
    case 'keys_exist': return say.errors.keysExist;
    case 'no_keys': return say.errors.noKeys;
    case 'keys_changed': return say.errors.keysChanged;
    case 'keys_behind': return say.errors.keysBehind;
    case 'device_removed': return say.errors.deviceRemoved;
    case 'backup_changed': return say.errors.backupChanged;
    case 'link_gone': return say.errors.linkGone;
    case 'keys_stale': return say.errors.keysStale;
    case 'chat_encrypted': return say.errors.chatEncrypted;
    case 'revision_taken': return say.errors.revisionTaken;
    case 'step_taken': return say.errors.stepTaken;
    case 'cannot_disable_owner': return say.errors.cannotDisableOwner;
    case 'confirm_mismatch': return say.errors.confirmMismatch;
    case 'owner_cannot_delete': return say.errors.ownerCannotDelete;
    case 'account_deleted': return say.errors.accountDeleted;
    case 'group_not_empty': return say.errors.groupNotEmpty;
    case 'invalid_trim': return say.errors.invalidTrim;
    case 'trim_not_confirmed': return say.errors.trimNotConfirmed;
    case 'user_not_found': return say.errors.userNotFound;
    case 'cannot_add_self': return say.errors.cannotAddSelf;
    case 'already_friends': return say.errors.alreadyFriends;
    case 'you_blocked_them': return say.errors.youBlockedThem;
    case 'not_friends': return say.errors.notFriends;
    case 'owner_only': return say.errors.ownerOnly;
    case 'cannot_chat_self': return say.errors.cannotChatSelf;
    case 'empty_message': return say.errors.emptyMessage;
    case 'message_too_long': return say.errors.messageTooLong(number(l.messageChars));
    case 'invalid_message': return say.errors.invalidMessage;
    case 'too_many_messages': return say.errors.tooManyMessages;
    case 'too_many_friend_requests': return say.errors.tooManyFriendRequests;
    case 'client_id_reused': case 'invalid_client_id': case 'invalid_seq': return say.errors.clientIdReused;
    case 'invalid_title': return say.errors.invalidTitle(l.nameChars);
    case 'no_members': return say.errors.noMembers;
    case 'group_too_big': case 'group_full': return say.errors.groupTooBig;
    case 'already_member': return say.errors.alreadyMember;
    case 'not_a_group': return say.errors.notAGroup;
    case 'invalid_name': return say.errors.threadName(l.nameChars);
    case 'invalid_root': return say.errors.threadRoot;
    case 'not_on_a_thread': return say.errors.notOnAThread;
    case 'room_full': return say.errors.roomFull;
    case 'room_not_empty': return say.errors.roomNotEmpty;
    case 'not_in_room': return say.errors.notInRoom;
    case 'thread_closed': return say.errors.threadClosed;
    case 'too_many_threads': return say.errors.tooManyThreads;
    case 'not_allowed': return say.errors.notAllowed;
    case 'leader_must_hand_over': return say.errors.leaderMustHandOver;
    case 'invalid_role': case 'invalid_member': return say.errors.invalidRole;
    case 'invalid_reply': return say.errors.invalidReply;
    case 'invalid_query': return say.errors.invalidQuery(l.searchChars);
    case 'pin_limit': return say.errors.pinLimit(l.pins);
    case 'invalid_reaction': return say.errors.invalidReaction;
    case 'banned': return say.errors.banned;
    case 'already_requested': return say.errors.alreadyRequested;
    case 'invalid_setting': return say.errors.invalidSetting;
    case 'use_leave': return say.errors.useLeave;
    case 'not_your_message': return say.errors.notYourMessage;
    case 'missing_fields': return say.errors.missingFields;
    case 'invalid_invite': return say.errors.invalidInvite(l.inviteDays, l.inviteUses);
    case 'too_large': return say.errors.tooLarge(formatSize(l.imageBytes), formatSize(l.fileBytes));
    case 'picture_too_large': return say.errors.pictureTooLarge(formatSize(l.imageBytes));
    case 'sticker_too_large': return say.errors.stickerTooLarge(formatSize(l.stickerBytes));
    case 'animated_too_large': return say.errors.animatedTooLarge(formatSize(l.animatedBytes));
    case 'animated_avatar_too_large': return say.errors.animatedAvatarTooLarge(formatSize(l.avatarAnimatedBytes));
    case 'invalid_crop': return say.errors.invalidCrop;
    case 'animated_cover': return say.errors.animatedCover;
    case 'invalid_about': return say.errors.invalidAbout(l.aboutChars, l.aboutLines);
    case 'video_cannot_shrink': return say.errors.videoCannotShrink;
    case 'video_too_large': return say.errors.videoTooLarge(formatSize(l.videoBytes), Math.floor(longestVideo(l.videoBytes) / 60));
    case 'image_dimensions': return say.errors.imageDimensions;
    case 'invalid_image': return say.errors.invalidImage;
    case 'busy': return say.errors.busy;
    case 'too_many_uploads': return say.errors.tooManyUploads;
    case 'daily_upload_limit': return say.errors.dailyUploadLimit(formatSize(l.uploadDailyBytes));
    case 'empty_upload': return say.errors.emptyUpload;
    case 'invalid_attachment': return say.errors.invalidAttachment;
    case 'too_many_attachments': return tooManyAttachments(l.attachments);
    case 'invalid_link': return say.errors.invalidLink;
    case 'bad_origin': return say.errors.badOrigin;
    case 'invalid_level': return say.errors.invalidLevel;
    case 'not_editable': return say.errors.notEditable;
    case 'invalid_sticker': return say.errors.invalidSticker;
    case 'invalid_mute': return say.errors.invalidMute;
    case 'invalid_kind': return say.errors.invalidKind;
    case 'invalid_note': return say.errors.invalidNote(l.noteChars);
    case 'sign_up_closed': return say.errors.signUpClosed;
    case 'sign_up_full': return say.errors.signUpFull;
    case 'invalid_contact': return say.errors.invalidContact(l.contactChars, l.contactReplyChars);
    case 'contact_full': return say.errors.contactFull;
    case 'pack_full': return say.errors.packFull(limits().stickersPerPack);
    case 'too_many_packs': return say.errors.tooManyPacks(limits().stickerPacksPerPerson);
    case 'pending_approval': return say.errors.pendingApproval;
    case 'not_a_request': return say.errors.notARequest;
    case 'invalid_language': return say.errors.invalidLanguage;
    case 'invalid_palette': return say.errors.invalidPalette;
    case 'invalid_pattern': return say.errors.invalidPattern;
    case 'update_required': return say.errors.updateRequired;
    case 'app_update_required': return say.errors.appUpdateRequired;
    case 'invalid_endpoint': return say.errors.invalidEndpoint;
    case 'invalid_keys': return say.errors.invalidKeys;
    case 'cannot_take_calls': return say.errors.cannotTakeCalls;
    case 'in_call': return say.errors.inCall;
    case 'call_waiting': return say.errors.callWaiting;
    case 'too_many_calls': return say.errors.tooManyCalls;
    case 'call_ended': return say.errors.callEnded;
    case 'call_answered': return say.errors.callAnswered;
    case 'not_in_call': return say.errors.notInCall;
    case 'invalid_call': return say.errors.invalidCall;
    case 'invalid_sdp': return say.errors.invalidSdp;
    case 'no_video': return say.errors.noVideo;
    case 'screen_taken': return say.errors.screenTaken;
    case 'no_screen': return say.errors.noScreen;
    case 'unsupported_version': return say.errors.unsupportedVersion;
    case 'network': return say.errors.network;
    case 'server': return say.errors.server;
    default: return say.errors.other;
  }
}

/** Said when a message would carry more pictures and files than the server takes, by the server or by the page before it asks. */
export const tooManyAttachments = (most: number): string => say.errors.tooManyAttachments(most);

/** The hint under a new password: longer where the password is the only thing asked at sign-in. */
export const passwordHint = (twoStep = false): string => say.common.passwordHint(twoStep ? limits().passwordMinTwoStep : limits().passwordMin);

/** At most `chars` characters as a person counts them (a flag or a family emoji is one), with "…" when cut. */
export function clip(text: string, chars: number): string {
  const parts = [...graphemes.segment(text)].map((s) => s.segment);
  return parts.length > chars ? parts.slice(0, chars).join('') + '…' : text;
}

/** A size in words: "1,2 MB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${number(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${number(bytes / (1024 * 1024))} MB`;
  return `${number(bytes / (1024 * 1024 * 1024))} GB`;
}
