// The only details of a person that other people may see.
// Never send a whole user: it holds the password hash and the login token.
export const PUBLIC_USER = {
    id: true,
    username: true,
    firstName: true,
    lastName: true,
    photoURL: true,
};
