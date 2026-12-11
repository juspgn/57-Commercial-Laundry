// Register. Next → Next → Next → Done submits; the Create account button sits in a sticky bar
// that rides above the keyboard, so it is always visible and tappable.
import { digitsOnly, validateMobile } from '@labahub/shared';
import { useState } from 'react';
import { Banner, Card, FormScreen, InputField, Muted, PrimaryButton, useInputChain } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { useAction } from '../../lib/hooks';

export function SignUpScreen() {
  const { signUp } = useAuth();
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [confirmEmail, setConfirmEmail] = useState(false);
  const { run, busy, error } = useAction(async () => {
    const res = await signUp({ fullName, mobile: digitsOnly(mobile), email, password });
    if (res.needsEmailConfirmation) setConfirmEmail(true);
  });

  const errors = {
    fullName: fullName.trim().length < 2 ? 'Enter your full name' : null,
    mobile: validateMobile(mobile),
    email: /^\S+@\S+\.\S+$/.test(email.trim()) ? null : 'Enter a valid email address',
    password: password.length < 8 ? 'Use at least 8 characters' : null,
  };
  const valid = Object.values(errors).every((e) => !e);
  const show = (k: keyof typeof errors) => (touched[k] ? errors[k] : null);
  const blur = (k: string) => () => setTouched((t) => ({ ...t, [k]: true }));
  const submit = () => {
    setTouched({ fullName: true, mobile: true, email: true, password: true });
    if (valid && !busy) void run();
  };
  const chain = useInputChain(submit);

  if (confirmEmail) {
    return (
      <FormScreen>
        <Banner tone="success" icon="mail" text="Check your email and tap the confirmation link, then sign in." />
      </FormScreen>
    );
  }

  return (
    <FormScreen footer={<PrimaryButton title="Create account" icon="person-add-outline" loading={busy} onPress={submit} style={{ flex: 1 }} />}>
      <Card>
        <InputField {...chain(0)} label="Full name" value={fullName} onChangeText={setFullName} onBlur={blur('fullName')} error={show('fullName')}
          autoComplete="name" textContentType="name" autoCapitalize="words" placeholder="Juan Dela Cruz" />
        <InputField
          {...chain(1)}
          label="Mobile number"
          value={mobile}
          onChangeText={(v) => setMobile(v.replace(/[^\d\s-]/g, ''))}
          onBlur={blur('mobile')}
          error={show('mobile')}
          hint="11 digits starting with 09, e.g. 0917 123 4567"
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          maxLength={13}
        />
        <InputField {...chain(2)} label="Email" value={email} onChangeText={setEmail} onBlur={blur('email')} error={show('email')}
          keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress" />
        <InputField {...chain(3, 'done')} label="Password" value={password} onChangeText={setPassword} onBlur={blur('password')} error={show('password')}
          secureTextEntry autoComplete="new-password" textContentType="newPassword" hint="At least 8 characters" />
        <Muted>New accounts are customer accounts. The shop owner can give staff access later.</Muted>
        {error ? <Banner tone="danger" icon="alert-circle" text={error.message} /> : null}
      </Card>
    </FormScreen>
  );
}
