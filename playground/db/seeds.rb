now = Time.current
month = now.beginning_of_month
accounts = [
  ["North Studio", "maya", "Maya", 1, "NORTH", 1000, %w[pending pending shipped shipped delivered delivered]],
  ["South Studio", "theo", "Theo", 11, "SOUTH", 2000, %w[pending pending pending shipped shipped delivered]]
]

Account.transaction do
  accounts.each do |account_name, handle, name, first_id, prefix, first_number, statuses|
    account = Account.find_or_create_by!(name: account_name)
    account.users.find_or_initialize_by(handle: handle).update!(name: name)
    statuses.each_with_index do |status, index|
      # Keep the fixture current, including when the server comes up near midnight on day one.
      created_at = month + (now - month) * (index + 1) / 7
      order = account.orders.find_or_initialize_by(number: "#{prefix}-#{first_number + index + 1}")
      order.id ||= first_id + index
      order.update!(
        status: status,
        total_cents: 4_500 + index * 1_575,
        created_at: created_at,
        internal_note: "Private operational note for #{account_name}"
      )
    end
  end
end
