// Splits an amount equally in whole paise, so the shares always add up to it.
// Example: 100 between 3 people is 33.34, 33.33 and 33.33.
const splitShares = (amount, people) => {
    const paise = Math.round(amount * 100);
    const base = Math.floor(paise / people);
    const extra = paise % people;
    return Array.from({ length: people }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
};

// Call this after anything that changes the amount or the members
const updateShares = async (db, groupId) => {
    const group = await db.group.findUnique({ where: { id: groupId } });
    const members = await db.groupMembers.findMany({ where: { groupId }, orderBy: { id: 'asc' } });
    const shares = splitShares(group.amount, members.length);

    for (let i = 0; i < members.length; i++) {
        await db.groupMembers.update({ where: { id: members[i].id }, data: { share: shares[i] } });
    }
};

export { splitShares, updateShares }
