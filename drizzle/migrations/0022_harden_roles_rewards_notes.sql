-- Role lookups only answer for the signed-in account itself.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user_id IS NOT NULL AND _user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$function$;

-- Only the studio (admins) can approve project notes.
CREATE OR REPLACE FUNCTION public.project_notes_stamp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at := now(); NEW.updated_by := auth.uid();
  IF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status <> 'approved') AND NOT public.has_role(auth.uid(),'admin') THEN
    RAISE EXCEPTION 'Only the studio can approve notes';
  END IF;
  RETURN NEW;
END $function$;

-- Admins cannot change their own referral records.
CREATE OR REPLACE FUNCTION public.referral_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND (NEW.referrer_id = auth.uid() OR (TG_OP = 'UPDATE' AND OLD.referrer_id = auth.uid())) THEN
    RAISE EXCEPTION 'You cannot manage your own referrals';
  END IF;
  IF NEW.referred_user_id IS NOT NULL AND NEW.referred_user_id = NEW.referrer_id THEN
    RAISE EXCEPTION 'Self-referrals are not allowed';
  END IF;
  IF EXISTS (SELECT 1 FROM profiles p WHERE p.user_id = NEW.referrer_id AND lower(p.email) = lower(NEW.referred_email)) THEN
    RAISE EXCEPTION 'Self-referrals are not allowed';
  END IF;
  IF NEW.status = 'converted' THEN
    IF NOT NEW.approved THEN RAISE EXCEPTION 'Approve the referral before marking it converted'; END IF;
    IF NOT NEW.deposit_paid THEN RAISE EXCEPTION 'A referral converts only after the deposit or first invoice is paid'; END IF;
    IF NEW.converted_at IS NULL THEN NEW.converted_at := now(); END IF;
  ELSE
    NEW.converted_at := NULL;
  END IF;
  IF NEW.status = 'rejected' THEN NEW.approved := false; END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = 'converted' AND OLD.status <> 'converted' THEN
    INSERT INTO reward_activity(user_id, activity_type, description)
    VALUES (NEW.referrer_id, 'referral_converted', coalesce(nullif(NEW.referred_name,''), NEW.referred_email) || ' became a paying client.');
  END IF;
  RETURN NEW;
END $function$;

-- Admins cannot override their own loyalty tier.
CREATE OR REPLACE FUNCTION public.tier_override_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND (
    (TG_OP <> 'DELETE' AND NEW.user_id = auth.uid()) OR (TG_OP <> 'INSERT' AND OLD.user_id = auth.uid())
  ) THEN
    RAISE EXCEPTION 'You cannot override your own tier';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS tier_override_rules ON public.tier_overrides;
CREATE TRIGGER tier_override_rules BEFORE INSERT OR UPDATE OR DELETE ON public.tier_overrides
  FOR EACH ROW EXECUTE FUNCTION public.tier_override_rules();
REVOKE EXECUTE ON FUNCTION public.tier_override_rules() FROM PUBLIC, anon, authenticated;