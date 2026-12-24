import { prisma } from '../../prisma/index.js'
import { ApiError, ApiResponse, AsyncHandler } from '../utils/index.js'
import { updateShares } from '../utils/shares.js'

// Returns the amount as a number, or stops with a clear message
const readAmount = (value) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) {
        throw new ApiError(400, 'Amount must be more than zero');
    }
    return amount;
};

// Returns the group, or stops if it is missing or the user is not in it
const findOwnGroup = async (groupId, userId) => {
    const group = await prisma.group.findUnique({ where: { id: Number(groupId) } });
    if (!group) throw new ApiError(404, 'Group not found');

    const membership = await prisma.groupMembers.findFirst({ where: { groupId: group.id, userId } });
    if (!membership) throw new ApiError(403, 'You are not a member of this group');

    return group;
};

// createGroup to create a new group : POST /api/group/create
const createGroup = AsyncHandler(async (req, res) => {
    const { name, description, groupTypes, members } = req.body;

    if (!name || !req.body.amount) {
        throw new ApiError(400, 'Please provide all the details');
    }
    const amount = readAmount(req.body.amount);

    const existingGroup = await prisma.group.findFirst({ where: { name } });
    if (existingGroup) {
        throw new ApiError(400, 'Group already exists');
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
                amount,
            },
        });

        for (const userId of memberIds) {
            await tx.groupMembers.create({ data: { userId, groupId: created.id } });
        }

        await updateShares(tx, created.id);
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


    // Find the group
    const group = await prisma.group.findFirst({
        where: {
            id: parseInt(req.params.id),
        },
    });

    // Check if the group exists
    if (!group) {
        throw new ApiError(400, 'Group not found');
    }

    // Check if the user is a member of the group
    const ifGroupMember = await prisma.groupMembers.findFirst({
        where: {
            groupId: parseInt(req.params.id),
            userId: req.user.id,
        },
    });

    // find all group members 
    let members = await prisma.groupMembers.findMany({
        where: {
            groupId: parseInt(req.params.id),
        },
        select : {
            userId : true,
        }
    });

    // get an array of members
    members = members.map((member) => member.userId);

    // get all user details from members and add it in group.members
    for (let i = 0; i < members.length; i++) {
        const user = await prisma.user.findFirst({
            where: {
                id: members[i],
            },
            select: {
                id: true,
                username: true,
                email: true,
                photoURL: true,
            },
        });

        // update the member array with user details
        members[i] = user;
    }

    // add the members array to the group object
    group.members = members;

    // if the user is a group member then only show the group details
    // else throw error
    if (!ifGroupMember) {
        throw new ApiError(400, 'You are not a member of this group');
    }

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
    const group = await findOwnGroup(groupId, req.user.id);
    const newMemberId = Number(userId);

    const existingMember = await prisma.groupMembers.findFirst({ where: { userId: newMemberId, groupId: group.id } });
    if (existingMember) {
        throw new ApiError(400, 'Member already exists');
    }

    // Add first, then split, so the new member is counted
    const member = await prisma.$transaction(async (tx) => {
        const added = await tx.groupMembers.create({ data: { userId: newMemberId, groupId: group.id } });
        await updateShares(tx, group.id);
        return tx.groupMembers.findUnique({ where: { id: added.id } });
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
    const group = await findOwnGroup(groupId, req.user.id);
    const memberId = Number(userId);

    if (group.adminId !== req.user.id && memberId !== req.user.id) {
        throw new ApiError(403, 'Only the group admin can remove other members');
    }
    if (memberId === group.adminId) {
        throw new ApiError(400, 'The group admin cannot be removed');
    }

    const groupMember = await prisma.groupMembers.findFirst({ where: { userId: memberId, groupId: group.id } });
    if (!groupMember) {
        throw new ApiError(404, 'This person is not in the group');
    }

    const member = await prisma.$transaction(async (tx) => {
        const removed = await tx.groupMembers.delete({ where: { id: groupMember.id } });
        await updateShares(tx, group.id);
        return removed;
    });

    return res.status(200).json(new ApiResponse(200, member, 'Member removed successfully'));
});

// updateGroup to update a group : PUT /api/group/update
const updateGroup = AsyncHandler(async (req, res) => {
    const { groupId, name, description, groupTypes } = req.body;

    if (!groupId) {
        throw new ApiError(400, 'Please provide the group id');
    }
    const group = await findOwnGroup(groupId, req.user.id);

    if (group.adminId !== req.user.id) {
        throw new ApiError(403, 'Only the group admin can change the group');
    }
    const amount = req.body.amount === undefined ? undefined : readAmount(req.body.amount);

    const updatedGroup = await prisma.$transaction(async (tx) => {
        const updated = await tx.group.update({
            where: { id: group.id },
            data: { name, description, currecy: req.body.currency || req.body.currecy, groupTypes, amount },
        });
        await updateShares(tx, group.id);
        return updated;
    });

    return res.status(200).json(new ApiResponse(200, updatedGroup, 'Group updated successfully'));
});

export { createGroup, getGroup, addToGroup, removeMember, updateGroup }
