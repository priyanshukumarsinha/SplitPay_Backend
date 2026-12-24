import { prisma } from '../../prisma/index.js'
import { ApiError, ApiResponse, AsyncHandler } from '../utils/index.js'
import { findLedger, findOwnGroup, changeGroup, readId } from '../utils/groups.js'
import { PUBLIC_USER } from '../utils/publicUser.js'

// createGroup to create a new group : POST /api/group/create
const createGroup = AsyncHandler(async (req, res) => {
    const { name, description, groupTypes, members } = req.body;

    if (!name?.trim()) {
        throw new ApiError(400, 'Please give the group a name');
    }

    // The admin is always a member, and nobody is added twice
    const memberIds = [...new Set([req.user.id, ...(members || []).map(Number)])];

    const group = await prisma.$transaction(async (tx) => {
        const created = await tx.group.create({
            data: {
                name,
                description: description || '',
                adminId: req.user.id,
                // the column is spelled "currecy" in the database
                currecy: req.body.currency || req.body.currecy,
                groupTypes,
            },
        });

        for (const userId of memberIds) {
            await tx.groupMembers.create({ data: { userId, groupId: created.id } });
        }

        return created;
    });

    return res.status(200).json(new ApiResponse(200, group, 'Group created successfully'));
});

// getGroup to get a group : GET /api/group/:id : testing done
const getGroup = AsyncHandler(async (req, res) => {
    // Check if the id is provided
    if (!req.params.id) {
        throw new ApiError(400, 'Please provide the group id');
    }


    const group = await findOwnGroup(prisma, req.params.id, req.user.id);

    // add the details of each member
    const memberships = await prisma.groupMembers.findMany({ where: { groupId: group.id }, orderBy: { id: 'asc' } });
    group.members = await prisma.user.findMany({
        where: { id: { in: memberships.map((member) => member.userId) } },
        select: PUBLIC_USER,
    });

    // Send the response
    const response = new ApiResponse(200, group, 'Group found successfully');
    return res.status(200).json(response);
});

// addToGroup to add a member to a group : POST /api/group/add
const addToGroup = AsyncHandler(async (req, res) => {
    const { userId, groupId } = req.body;

    if (!userId || !groupId) {
        throw new ApiError(400, 'Please provide the user id and group id');
    }
    const group = await findOwnGroup(prisma, groupId, req.user.id);
    const newMemberId = readId(userId, 'user id');

    if (!(await prisma.user.findUnique({ where: { id: newMemberId }, select: { id: true } }))) {
        throw new ApiError(404, 'User not found');
    }

    const member = await changeGroup(prisma, group.id, async (tx) => {
        const existingMember = await tx.groupMembers.findFirst({ where: { userId: newMemberId, groupId: group.id } });
        if (existingMember) throw new ApiError(400, 'Member already exists');
        return tx.groupMembers.create({ data: { userId: newMemberId, groupId: group.id } });
    });

    return res.status(200).json(new ApiResponse(200, member, 'Member added successfully'));
});

// removeMember to remove a member from a group : DELETE /api/group/remove
// The admin can remove anyone else. Other members can only leave.
const removeMember = AsyncHandler(async (req, res) => {
    const { userId, groupId } = req.body;

    if (!userId || !groupId) {
        throw new ApiError(400, 'Please provide the user id and group id');
    }
    const group = await findOwnGroup(prisma, groupId, req.user.id);
    const memberId = Number(userId);

    if (group.adminId !== req.user.id && memberId !== req.user.id) {
        throw new ApiError(403, 'Only the group admin can remove other members');
    }
    if (memberId === group.adminId) {
        throw new ApiError(400, 'The group admin cannot be removed');
    }

    const member = await changeGroup(prisma, group.id, async (tx) => {
        const groupMember = await tx.groupMembers.findFirst({ where: { userId: memberId, groupId: group.id } });
        if (!groupMember) throw new ApiError(404, 'This person is not in the group');

        const { balances } = await findLedger(tx, group.id);
        if (balances.get(memberId) !== 0) {
            throw new ApiError(400, 'Settle up first. This person still owes or is owed money');
        }
        return tx.groupMembers.delete({ where: { id: groupMember.id } });
    });

    return res.status(200).json(new ApiResponse(200, member, 'Member removed successfully'));
});

// updateGroup to update a group : PUT /api/group/update
const updateGroup = AsyncHandler(async (req, res) => {
    const { groupId, name, description, groupTypes } = req.body;

    if (!groupId) {
        throw new ApiError(400, 'Please provide the group id');
    }
    const group = await findOwnGroup(prisma, groupId, req.user.id);

    if (group.adminId !== req.user.id) {
        throw new ApiError(403, 'Only the group admin can change the group');
    }

    const updatedGroup = await prisma.group.update({
        where: { id: group.id },
        data: { name, description, currecy: req.body.currency || req.body.currecy, groupTypes },
    });

    return res.status(200).json(new ApiResponse(200, updatedGroup, 'Group updated successfully'));
});

export { createGroup, getGroup, addToGroup, removeMember, updateGroup }
