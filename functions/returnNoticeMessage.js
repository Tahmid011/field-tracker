// Shared with the admin editor. Keep this module free of server dependencies.
const defaultMessage = 'আপনি বর্তমানে আপনার নির্ধারিত কর্মক্ষেত্রের বাইরে অবস্থান করছেন। অনুগ্রহ করে আপনার নির্ধারিত কর্মক্ষেত্রে ফিরে আসুন অথবা আপনার সুপারভাইজারের সঙ্গে যোগাযোগ করুন।';
const maxLength = 500;
const reminderCooldownMs = 30 * 60 * 1000;

function validMessage(value) {
  return typeof value === 'string' && value.length <= maxLength &&
    /[^\s\u200b-\u200f\u202a-\u202e\u2060-\u206f]/.test(value) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
}

module.exports = { defaultMessage, maxLength, validMessage, reminderCooldownMs };
