-- Production revokes database CONNECT from PUBLIC. Grant it to the service role
-- so its login can reach the Pawprint functions without inheriting legacy access.
do $$
begin
  execute format('grant connect on database %I to hub_pawprint_web', current_database());
end
$$;
